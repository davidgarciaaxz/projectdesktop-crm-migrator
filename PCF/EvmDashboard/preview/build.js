const path = require("path");
const esbuild = require("C:/Users/PabloCortésEchegaray/AppData/Local/Temp/cursor-sandbox-cache/66002e13bfcf5713cd24e11470cc8187/npm/_npx/beb367dfa21eb3f5/node_modules/esbuild");

const root = path.resolve(__dirname, "..");
const runtime = path.join(__dirname, "jsx-runtime.ts");

esbuild.buildSync({
    absWorkingDir: root,
    entryPoints: ["preview/main.tsx"],
    bundle: true,
    outfile: "preview/bundle.js",
    format: "iife",
    jsx: "transform",
    alias: {
        "react/jsx-runtime": runtime,
        "react/jsx-dev-runtime": runtime,
    },
    define: { "process.env.NODE_ENV": "\"production\"" },
    logLevel: "info",
});
