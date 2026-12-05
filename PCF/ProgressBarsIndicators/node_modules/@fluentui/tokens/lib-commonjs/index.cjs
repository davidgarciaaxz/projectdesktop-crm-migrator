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
        return _utils.createDarkTheme;
    },
    get createHighContrastTheme () {
        return _utils.createHighContrastTheme;
    },
    get createLightTheme () {
        return _utils.createLightTheme;
    },
    get createTeamsDarkTheme () {
        return _utils.createTeamsDarkTheme;
    },
    get teamsDarkTheme () {
        return _themes.teamsDarkTheme;
    },
    get teamsDarkV21Theme () {
        return _themes.teamsDarkV21Theme;
    },
    get teamsHighContrastTheme () {
        return _themes.teamsHighContrastTheme;
    },
    get teamsLightTheme () {
        return _themes.teamsLightTheme;
    },
    get teamsLightV21Theme () {
        return _themes.teamsLightV21Theme;
    },
    get themeToTokensObject () {
        return _themeToTokensObject.themeToTokensObject;
    },
    get tokens () {
        return _tokens.tokens;
    },
    get typographyStyles () {
        return _global.typographyStyles;
    },
    get webDarkTheme () {
        return _themes.webDarkTheme;
    },
    get webLightTheme () {
        return _themes.webLightTheme;
    }
});
const _themes = require("./themes/index.cjs");
const _utils = require("./utils/index.cjs");
const _themeToTokensObject = require("./themeToTokensObject.cjs");
const _tokens = require("./tokens.cjs");
const _global = require("./global/index.cjs");
