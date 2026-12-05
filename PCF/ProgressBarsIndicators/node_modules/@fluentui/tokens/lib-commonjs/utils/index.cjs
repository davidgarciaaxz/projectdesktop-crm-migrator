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
    get createDarkTheme () {
        return _createDarkTheme.createDarkTheme;
    },
    get createHighContrastTheme () {
        return _createHighContrastTheme.createHighContrastTheme;
    },
    get createLightTheme () {
        return _createLightTheme.createLightTheme;
    },
    get createTeamsDarkTheme () {
        return _createTeamsDarkTheme.createTeamsDarkTheme;
    }
});
const _createLightTheme = require("./createLightTheme.cjs");
const _createDarkTheme = require("./createDarkTheme.cjs");
const _createTeamsDarkTheme = require("./createTeamsDarkTheme.cjs");
const _createHighContrastTheme = require("./createHighContrastTheme.cjs");
