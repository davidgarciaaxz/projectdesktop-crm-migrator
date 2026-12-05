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
        return teamsDarkTheme;
    },
    get teamsDarkV21Theme () {
        return teamsDarkV21Theme;
    }
});
const _createTeamsDarkTheme = require("../../utils/createTeamsDarkTheme.cjs");
const _brandColors = require("../../global/brandColors.cjs");
const _teamsFontFamilies = require("../../alias/teamsFontFamilies.cjs");
const teamsDarkTheme = {
    ...(0, _createTeamsDarkTheme.createTeamsDarkTheme)(_brandColors.brandTeams),
    ..._teamsFontFamilies.fontFamilies
};
const teamsDarkV21Theme = {
    ...(0, _createTeamsDarkTheme.createTeamsDarkTheme)(_brandColors.brandTeamsV21),
    ..._teamsFontFamilies.fontFamilies
};
