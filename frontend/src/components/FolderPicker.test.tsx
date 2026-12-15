import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import type { DirListing } from "../api/types";
import { fakeDirs, listing } from "./__fixtures__/fakeDirs";
import { FolderPicker } from "./FolderPicker";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const open = (props: { start?: string; base?: string } = {}) => {
  const onPick = vi.fn();
  const onClose = vi.fn();
  render(<FolderPicker {...props} onPick={onPick} onClose={onClose} />);
  return { onPick, onClose };
};

describe("FolderPicker", () => {
  it("lists the folders of the start folder", async () => {
    const dirs = fakeDirs();
    open({ start: "/home/u/proj", base: "/home/u" });
    expect(await screen.findByRole("button", { name: "build" })).toBeTruthy();
    expect(dirs).toHaveBeenCalledWith("/home/u/proj", "/home/u", false);
    expect((screen.getByLabelText("Folder") as HTMLInputElement).value).toBe("/home/u/proj");
  });

  it("opens a folder on click", async () => {
    const dirs = fakeDirs();
    open({ start: "/home/u" });
    fireEvent.click(await screen.findByRole("button", { name: "proj" }));
    expect(await screen.findByRole("button", { name: "build" })).toBeTruthy();
    expect(dirs).toHaveBeenLastCalledWith("/home/u/proj", undefined, false);
  });

  it("goes up to the parent, and not past the top", async () => {
    const dirs = fakeDirs();
    open({ start: "/home" });
    await screen.findByRole("button", { name: "u" });
    fireEvent.click(screen.getByRole("button", { name: "Up" }));
    expect(await screen.findByRole("button", { name: "srv" })).toBeTruthy();
    expect(dirs).toHaveBeenLastCalledWith("/", undefined, false);
    expect((screen.getByRole("button", { name: "Up" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("opens a typed path on Enter", async () => {
    fakeDirs();
    open({ start: "/home/u" });
    await screen.findByRole("button", { name: "proj" });
    const bar = screen.getByLabelText("Folder");
    fireEvent.change(bar, { target: { value: "/srv" } });
    fireEvent.keyDown(bar, { key: "Enter" });
    expect(await screen.findByText("no subfolders")).toBeTruthy();
    expect((bar as HTMLInputElement).value).toBe("/srv");
  });

  it("shows hidden folders on request", async () => {
    const dirs = fakeDirs();
    open({ start: "/home/u", base: "/home" });
    await screen.findByRole("button", { name: "proj" });
    fireEvent.click(screen.getByLabelText("show hidden"));
    await vi.waitFor(() => expect(dirs).toHaveBeenLastCalledWith("/home/u", "/home", true));
  });

  it("selects the folder it is in", async () => {
    fakeDirs();
    const { onPick, onClose } = open({ start: "/home/u/proj", base: "/home/u" });
    await screen.findByRole("button", { name: "build" });
    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    expect(onPick).toHaveBeenCalledWith("/home/u/proj", "proj");
    expect(onClose).toHaveBeenCalled();
  });

  it("closes on Cancel and on Escape without picking", async () => {
    fakeDirs();
    const { onPick, onClose } = open({ start: "/home/u" });
    await screen.findByRole("button", { name: "proj" });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onPick).not.toHaveBeenCalled();
  });

  it("keeps the listing and shows the error when a folder cannot be read", async () => {
    fakeDirs(["/home/u/proj"]);
    open({ start: "/home/u" });
    fireEvent.click(await screen.findByRole("button", { name: "proj" }));
    expect(await screen.findByText("cannot read /home/u/proj")).toBeTruthy();
    expect(screen.getByRole("button", { name: "lib" })).toBeTruthy();
  });

  it("falls back to the default folder when the start cannot be read, showing why", async () => {
    const dirs = fakeDirs(["/outside"]);
    open({ start: "/outside" });
    expect(await screen.findByRole("button", { name: "proj" })).toBeTruthy();
    expect(dirs).toHaveBeenLastCalledWith(undefined, undefined, false);
    expect(screen.getByText("cannot read /outside")).toBeTruthy();
  });

  it("keeps the folder asked for last when the first answer arrives late", async () => {
    let release: (l: DirListing) => void = () => undefined;
    vi.spyOn(api, "dirs")
      .mockImplementationOnce(() => new Promise((resolve) => (release = resolve)))
      .mockImplementation(async (path) => listing(path!));
    open({ start: "/home/u" });
    const bar = screen.getByLabelText("Folder") as HTMLInputElement;
    fireEvent.change(bar, { target: { value: "/srv" } });
    fireEvent.keyDown(bar, { key: "Enter" });
    expect(await screen.findByText("no subfolders")).toBeTruthy();
    await act(async () => release(listing("/home/u")));
    expect(screen.queryByRole("button", { name: "proj" })).toBeNull();
    expect(bar.value).toBe("/srv");
  });

  it("keeps keys from reaching the page behind it", async () => {
    const behind = vi.fn();
    window.addEventListener("keydown", behind);
    try {
      fakeDirs();
      open({ start: "/home/u" });
      fireEvent.keyDown(await screen.findByRole("button", { name: "proj" }), { key: " " });
      fireEvent.keyDown(document.body, { key: "ArrowRight" });
      expect(behind).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", behind);
    }
  });

  it("keeps Tab inside the dialog", async () => {
    fakeDirs();
    open({ start: "/srv" });
    await screen.findByText("no subfolders");
    const bar = screen.getByLabelText("Folder");
    const select = screen.getByRole("button", { name: "Select" });
    select.focus();
    fireEvent.keyDown(select, { key: "Tab" });
    expect(document.activeElement).toBe(bar);
    fireEvent.keyDown(bar, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(select);
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document.body, { key: "Tab" });
    expect(document.activeElement).toBe(bar);
  });
});
