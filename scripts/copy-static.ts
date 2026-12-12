// Copies the window's static files beside its compiled script.
import { copyFileSync, mkdirSync } from "node:fs";

const target = new URL("../dist/ui/", import.meta.url);
mkdirSync(target, { recursive: true });
for (const name of ["index.html", "style.css"]) {
  copyFileSync(new URL(`../src/ui/${name}`, import.meta.url), new URL(name, target));
}
