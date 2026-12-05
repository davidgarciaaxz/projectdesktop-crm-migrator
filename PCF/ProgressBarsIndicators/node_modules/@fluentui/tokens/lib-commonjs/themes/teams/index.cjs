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
    get teamsDarkTheme () {
        return _darkTheme.teamsDarkTheme;
    },
    get teamsDarkV21Theme () {
        return _darkTheme.teamsDarkV21Theme;
    },
    get teamsHighContrastTheme () {
        return _highContrastTheme.teamsHighContrastTheme;
    },
    get teamsLightTheme () {
        return _lightTheme.teamsLightTheme;
    },
    get teamsLightV21Theme () {
        return _lightTheme.teamsLightV21Theme;
    }
});
const _lightTheme = require("./lightTheme.cjs");
const _darkTheme = require("./darkTheme.cjs");
const _highContrastTheme = require("./highContrastTheme.cjs");
