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
    get teamsLightTheme () {
        return teamsLightTheme;
    },
    get teamsLightV21Theme () {
        return teamsLightV21Theme;
    }
});
const _createLightTheme = require("../../utils/createLightTheme.cjs");
const _brandColors = require("../../global/brandColors.cjs");
const _teamsFontFamilies = require("../../alias/teamsFontFamilies.cjs");
const teamsLightTheme = {
    ...(0, _createLightTheme.createLightTheme)(_brandColors.brandTeams),
    ..._teamsFontFamilies.fontFamilies
};
const teamsLightV21Theme = {
    ...(0, _createLightTheme.createLightTheme)(_brandColors.brandTeamsV21),
    ..._teamsFontFamilies.fontFamilies
};
