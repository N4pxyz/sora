
const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
const PROVIDERS = ["animein", "nanimeid"];

function buildProvider(name) {
  const sourcePath = path.join(
    ROOT, "src", "providers", name, "index.js"
  );

  const configPath = path.join(
    ROOT, "src", "providers", name, "config.js"
  );

  const outputPath = path.join(
    ROOT, "providers", `${name}.js`
  );

  if (!fs.existsSync(sourcePath)) {
    throw new Error(`Source tidak ditemukan: ${sourcePath}`);
  }

  if (!fs.existsSync(configPath)) {
    throw new Error(`Config tidak ditemukan: ${configPath}`);
  }

  const marker = "// @CONFIG@";
  let source = fs.readFileSync(sourcePath, "utf8");

  const markerCount = source.split(marker).length - 1;

  if (markerCount !== 1) {
    throw new Error(
      `${name}: marker ${marker} harus ada tepat satu kali.`
    );
  }

  delete require.cache[require.resolve(configPath)];
  const config = require(configPath);

  const configCode = Object.entries(config)
    .map(([key, value]) => {
      return `const ${key} = ${JSON.stringify(value, null, 2)};`;
    })
    .join("\n\n");

  source = source.replace(marker, configCode);

  fs.mkdirSync(path.dirname(outputPath), {
    recursive: true
  });

  fs.writeFileSync(outputPath, source, "utf8");

  console.log(`Berhasil build: providers/${name}.js`);
}

const selected = process.argv[2];
const targets = selected ? [selected] : PROVIDERS;

for (const name of targets) {
  if (!PROVIDERS.includes(name)) {
    throw new Error(`Provider tidak dikenal: ${name}`);
  }

  buildProvider(name);
}

console.log("Build selesai.");
