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
        return _index.teamsDarkTheme;
    },
    get teamsDarkV21Theme () {
        return _index.teamsDarkV21Theme;
    },
    get teamsHighContrastTheme () {
        return _index.teamsHighContrastTheme;
    },
    get teamsLightTheme () {
        return _index.teamsLightTheme;
    },
    get teamsLightV21Theme () {
        return _index.teamsLightV21Theme;
    },
    get webDarkTheme () {
        return _index1.webDarkTheme;
    },
    get webLightTheme () {
        return _index1.webLightTheme;
    }
});
const _index = require("./teams/index.cjs");
const _index1 = require("./web/index.cjs");
