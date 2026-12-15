const fs = require("fs");
const xml = fs.readFileSync("EvmDashboard/strings/EvmDashboard.3082.resx", "utf8");
const out = {};
const pattern = /<data name="([^"]+)"[^>]*>\s*<value>([^<]*)<\/value>/g;
let match = pattern.exec(xml);
while (match) {
    out[match[1]] = match[2].replace(/&amp;/g, "&");
    match = pattern.exec(xml);
}
fs.writeFileSync("preview/strings.json", JSON.stringify(out));
console.log(Object.keys(out).length);
