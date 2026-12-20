// Removes compiled output, so deleted or renamed tests cannot linger and run.
const fs = require("fs");
const path = require("path");

fs.rmSync(path.join(__dirname, "..", "out"), { recursive: true, force: true });
