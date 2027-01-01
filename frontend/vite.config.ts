/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, type Plugin } from "vite";

const server = process.env.PRAENORA_DASHBOARD_URL ?? "http://127.0.0.1:8765";

const LICENSES = "third-party-licenses.txt";

/** Bundled packages that ship no license text, and the package of the same repository, under the same license, that does. */
const LICENSED_AS: Record<string, string> = { "react-compiler-runtime": "react" };

/** Completes the licenses of the bundled packages: with the text that a package leaves out, and with the NOTICE files, as
 * Apache-2.0 asks. Fails the build when a package has no text. */
function notices(): Plugin {
  return {
    name: "third-party-notices",
    apply: "build",
    writeBundle(options) {
      const file = join(options.dir!, LICENSES);
      const sections = readFileSync(file, "utf8").split(/^(?=## \S+ - \d)/m);
      const text = (section: string) => section.slice(section.indexOf("\n")).trim();
      const named = (name: string) => sections.find((s) => s.startsWith(`## ${name} - `));
      const whole = sections.map((section) => {
        if (text(section)) return section;
        const name = section.split(" ")[1];
        const other = named(LICENSED_AS[name] ?? "");
        if (!other || !text(other)) this.error(`${name} is bundled without a license text: see LICENSED_AS in vite.config.ts`);
        return `${section.trim()}\n\n${text(other)}\n\n`;
      });
      writeFileSync(file, whole.join(""));
      const packages = new Set<string>();
      for (const id of this.getModuleIds()) {
        const root = /[^\0]*\/node_modules\/(?:@[^/]+\/)?[^/]+/.exec(id)?.[0];
        if (root) packages.add(root);
      }
      for (const root of [...packages].sort()) {
        const notice = join(root, "NOTICE");
        if (!existsSync(notice)) continue;
        const name = root.slice(root.lastIndexOf("/node_modules/") + "/node_modules/".length);
        appendFileSync(file, `\n## NOTICE of ${name}\n\n${readFileSync(notice, "utf8").trim()}\n`);
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), notices()],
  build: {
    outDir: "../src/praenora_dashboard/static",
    emptyOutDir: true,
    license: { fileName: LICENSES }, // of the packages bundled in the client
    chunkSizeWarningLimit: 4096,
  },
  server: {
    proxy: {
      "/api": { target: server, ws: true, changeOrigin: true },
    },
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
