/* AXAZURE - Avance PM
 * Namespace: Axazure.AvancePM
 *  - Task form  : OnLoad -> onTaskLoad(executionContext)   (axz_pmpercentcomplete read-only on summary tasks)
 *  - Project form: OnLoad -> onProjectLoad(executionContext)   (restores schedule tab focus after a recalculation)
 *  - Project form: command bar button -> recalculate(primaryControl)  (calls Custom API axz_RecalculatePMProgress)
 */
var Axazure = Axazure || {};
Axazure.AvancePM = (function () {
    "use strict";
    var PM_FIELD = "axz_pmpercentcomplete";
    var PEX_TAB = "PexWebTab";
    var FOCUS_KEY = "axz_avancepm_focus_pex";

    /** Disable PM % Complete on summary tasks. Leaf tasks stay editable. */
    function onTaskLoad(executionContext) {
        try {
            var formContext = executionContext.getFormContext();
            var summary = formContext.getAttribute("msdyn_summary");
            var ctrl = formContext.getControl(PM_FIELD);
            if (!ctrl) { return; }
            ctrl.setDisabled(!!(summary && summary.getValue()));
        } catch (e) {
            console.error("Axazure.AvancePM.onTaskLoad: " + e.message);
        }
    }

    /** Project form OnLoad: after a recalculation reload, put the focus back on the schedule tab. */
    function onProjectLoad(executionContext) {
        try {
            if (!sessionStorage.getItem(FOCUS_KEY)) { return; }
            sessionStorage.removeItem(FOCUS_KEY);
            var tabs = executionContext.getFormContext().ui.tabs;
            console.log("Axazure.AvancePM tabs: " + tabs.get().map(function (t) { return t.getName() + " (" + t.getLabel() + ")"; }).join(", "));
            var focus = function () { var tab = tabs.get(PEX_TAB); if (tab) { tab.setFocus(); } };
            focus();
            // the project form can select its default tab after OnLoad: retry once
            setTimeout(focus, 1500);
        } catch (e) {
            console.error("Axazure.AvancePM.onProjectLoad: " + e.message);
        }
    }

    /** Command bar handler: recalculate PM progress for the current project, then refresh the form. */
    function recalculate(formContext) {
        var projectId = formContext.data.entity.getId().replace(/[{}]/g, "");
        var request = {
            entity: { entityType: "msdyn_project", id: projectId },
            getMetadata: function () {
                return { boundParameter: "entity", operationType: 0, operationName: "axz_RecalculatePMProgress",
                         parameterTypes: { entity: { typeName: "mscrm.msdyn_project", structuralProperty: 5 } } };
            }
        };
        Xrm.Utility.showProgressIndicator("Recalculating PM progress...");
        return Xrm.WebApi.online.execute(request)
            .then(function (r) { return r.json(); })
            .then(function (res) {
                Xrm.Utility.closeProgressIndicator();
                return Xrm.Navigation.openAlertDialog({
                    text: "Done. Project: " + res.ProjectPercent + "%. Tasks processed: " + res.TasksProcessed +
                          ", updated: " + res.TasksUpdated + "."
                }).then(function () {
                    // data.refresh does not make the schedule grid reload its tasks: reopen the form instead
                    // and let onProjectLoad restore the tab focus
                    sessionStorage.setItem(FOCUS_KEY, "1");
                    return Xrm.Navigation.openForm({ entityName: "msdyn_project", entityId: projectId });
                });
            })
            .catch(function (err) {
                Xrm.Utility.closeProgressIndicator();
                return Xrm.Navigation.openErrorDialog({ message: "PM progress recalculation failed: " + err.message });
            });
    }

    /** Command bar handler "Calcular EVM": opens the month dialog (axz_EvmDialog.html); the form is refreshed when the dialog is closed. */
    function calculateEvm(formContext) {
        var projectId = formContext.data.entity.getId().replace(/[{}]/g, "");
        return Xrm.Navigation.navigateTo(
            { pageType: "webresource", webresourceName: "axz_EvmDialog.html", data: projectId },
            { target: 2, position: 1, width: { value: 440, unit: "px" }, height: { value: 420, unit: "px" }, title: "Calculate EVM" })
            .then(function () { return formContext.data.refresh(false); });
    }

    return { onTaskLoad: onTaskLoad, onProjectLoad: onProjectLoad, recalculate: recalculate, calculateEvm: calculateEvm };
})();
