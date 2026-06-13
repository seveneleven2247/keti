import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const outDir = join(root, "qa");
const htmlPath = join(root, "index.html");
const chromeBin = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const width = 1440;
const height = 900;

function runChrome(args, screenshotPath) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(chromeBin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    let settled = false;
    const startedAt = Date.now();
    const timer = setInterval(async () => {
      try {
        const data = await readFile(screenshotPath);
        if (data.length > 0) {
          settled = true;
          clearInterval(timer);
          child.kill("SIGTERM");
          resolveRun();
        }
      } catch {
        if (Date.now() - startedAt > 20000) {
          settled = true;
          clearInterval(timer);
          child.kill("SIGTERM");
          rejectRun(new Error(`Timed out waiting for screenshot: ${screenshotPath}\n${stderr.trim()}`));
        }
      }
    }, 250);
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearInterval(timer);
      rejectRun(error);
    });
    child.on("close", (code, signal) => {
      if (settled) return;
      settled = true;
      clearInterval(timer);
      if (code === 0) resolveRun();
      else rejectRun(new Error(`Chrome exited with code=${code} signal=${signal}\n${stderr.trim()}`));
    });
  });
}

async function main() {
  const html = await readFile(htmlPath, "utf8");
  const slideCount = (html.match(/<section class="slide/g) || []).length;
  const imageRefs = Array.from(html.matchAll(/<img\s+[^>]*src="([^"]+)"/g)).map((match) => match[1]);
  const missingImages = [];

  for (const ref of imageRefs) {
    try {
      await readFile(resolve(root, ref));
    } catch {
      missingImages.push(ref);
    }
  }

  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });

  const baseUrl = pathToFileURL(htmlPath).href;
  for (let i = 1; i <= slideCount; i += 1) {
    console.log(`Capturing slide ${i}/${slideCount}`);
    const screenshotPath = join(outDir, `slide-${String(i).padStart(2, "0")}.png`);
    const userDataDir = join("/tmp", `deck-qa-chrome-${process.pid}-${i}`);
    await runChrome([
      "--headless=new",
      "--disable-gpu",
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-crash-reporter",
      "--disable-breakpad",
      "--disable-default-apps",
      "--disable-extensions",
      "--disable-sync",
      "--metrics-recording-only",
      "--no-service-autorun",
      "--no-first-run",
      "--no-default-browser-check",
      "--password-store=basic",
      "--use-mock-keychain",
      "--run-all-compositor-stages-before-draw",
      "--virtual-time-budget=1000",
      `--user-data-dir=${userDataDir}`,
      `--window-size=${width},${height}`,
      `--screenshot=${screenshotPath}`,
      `${baseUrl}?slide=${i}`,
    ], screenshotPath);
    await rm(userDataDir, { recursive: true, force: true }).catch(() => {});
  }

  const report = {
    generatedAt: new Date().toISOString(),
    viewport: { width, height },
    slideCount,
    screenshotCount: slideCount,
    missingImages,
  };
  await writeFile(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
}

await main();
