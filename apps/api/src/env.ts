import path from "path";
try {
    process.loadEnvFile(path.resolve(import.meta.dirname, "../../../.env"));
} catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
}