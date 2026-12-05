"use strict";
Object.defineProperty(exports, "__esModule", {
    value: true
});
function _export(target, all) {
    for(var name in all)Object.defineProperty(target, name, {
        enumerable: true,
        get: Object.getOwnPropertyDescriptor(all, name).get
    });
}
_export(exports, {
    get webDarkTheme () {
        return _darkTheme.webDarkTheme;
    },
    get webLightTheme () {
        return _lightTheme.webLightTheme;
    }
});
const _lightTheme = require("./lightTheme.cjs");
const _darkTheme = require("./darkTheme.cjs");
