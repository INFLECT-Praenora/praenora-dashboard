import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeDirs } from "./__fixtures__/fakeDirs";
import { PathInput } from "./PathInput";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function Field({ initial = "", multi = false, base }: { initial?: string; multi?: boolean; base?: string }) {
  const [value, setValue] = useState(initial);
  return <PathInput value={value} onChange={setValue} multi={multi} base={base} />;
}

const field = () => screen.getByRole("textbox", { name: "" }) as HTMLInputElement | HTMLTextAreaElement;

async function pick(...path: string[]) {
  fireEvent.click(screen.getByRole("button", { name: "Browse for a folder" }));
  for (const name of path) {
    fireEvent.click(await screen.findByRole("button", { name }));
    await screen.findByDisplayValue(new RegExp(`/${name}$`));
  }
  fireEvent.click(screen.getByRole("button", { name: "Select" }));
}

describe("PathInput", () => {
  it("replaces a single path with the picked folder", async () => {
    const dirs = fakeDirs();
    render(<Field initial="/home/u" />);
    await pick("proj");
    expect(dirs).toHaveBeenNthCalledWith(1, "/home/u", undefined, false);
    expect(field().value).toBe("/home/u/proj");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("starts an empty list at the base and adds the folder relative to it", async () => {
    const dirs = fakeDirs();
    render(<Field multi base="/home/u" />);
    await pick("proj");
    expect(dirs).toHaveBeenNthCalledWith(1, "/home/u", "/home/u", false);
    expect(field().value).toBe("proj");
  });

  it("starts from the last line and appends a new line", async () => {
    const dirs = fakeDirs();
    render(<Field multi base="/home/u" initial={"proj\nlib\n"} />);
    fireEvent.click(screen.getByRole("button", { name: "Browse for a folder" }));
    await screen.findByRole("dialog");
    expect(dirs).toHaveBeenNthCalledWith(1, "lib", "/home/u", false);
    fireEvent.click(await screen.findByRole("button", { name: "Up" }));
    fireEvent.click(await screen.findByRole("button", { name: "proj" }));
    fireEvent.click(await screen.findByRole("button", { name: "build" }));
    await screen.findByText("no subfolders");
    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    expect(field().value).toBe("proj\nlib\nproj/build");
  });

  it("adds an absolute path for a folder outside the base", async () => {
    fakeDirs();
    render(<Field multi base="/srv" initial="/home/u" />);
    await pick("proj");
    expect(field().value).toBe("/home/u\n/home/u/proj");
  });

  it("does not add a folder that is already listed", async () => {
    fakeDirs();
    render(<Field multi base="/home/u" initial="proj" />);
    fireEvent.click(screen.getByRole("button", { name: "Browse for a folder" }));
    await screen.findByRole("button", { name: "build" });
    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    expect(field().value).toBe("proj");
  });

  it("does not add a folder listed under another spelling", async () => {
    fakeDirs();
    for (const initial of ["./proj/", "/home/u/proj"]) {
      render(<Field multi base="/home/u" initial={initial} />);
      fireEvent.click(screen.getByRole("button", { name: "Browse for a folder" }));
      await screen.findByRole("button", { name: "build" });
      fireEvent.click(screen.getByRole("button", { name: "Select" }));
      expect(field().value).toBe(initial);
      cleanup();
    }
  });

  it("adds the root itself as '.'", async () => {
    fakeDirs();
    render(<Field multi base="/home/u" />);
    fireEvent.click(screen.getByRole("button", { name: "Browse for a folder" }));
    await screen.findByRole("button", { name: "proj" });
    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    expect(field().value).toBe(".");
  });

  it("gives focus back to the browse button when the dialog closes", async () => {
    fakeDirs();
    render(<Field initial="/home/u" />);
    const browse = screen.getByRole("button", { name: "Browse for a folder" });
    fireEvent.click(browse);
    await screen.findByRole("button", { name: "proj" });
    expect(document.activeElement).not.toBe(browse);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(browse);
  });
});
