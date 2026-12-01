var Axazure = Axazure || {};
Axazure.ProjectBaseline = Axazure.ProjectBaseline || {};

Axazure.ProjectBaseline.openQuickCreate = function (primaryControl) {
    var project = Axazure.ProjectBaseline._project(primaryControl);
    if (!project || !project.id) {
        Xrm.Navigation.openAlertDialog({ text: "Guarda el proyecto antes de crear una baseline." });
        return;
    }

    var projectId = project.id;
    var formContext = project.form;

    Xrm.Utility.showProgressIndicator("Abriendo la Project Baseline...");
    Axazure.ProjectBaseline._projectName(project)
        .then(function (projectName) {
            project.name = projectName;
            return Axazure.ProjectBaseline._ensureCanCreate();
        })
        .then(function () {
            return Xrm.WebApi.retrieveMultipleRecords(
                "axz_projectbaseline",
                "?$select=axz_projectbaselineid&$filter=_axz_projectid_value eq " + projectId + " and axz_status eq 1&$top=1"
            );
        })
        .then(function (result) {
            Xrm.Utility.closeProgressIndicator();
            if (result.entities.length > 0) {
                return Xrm.Navigation.openAlertDialog({ text: "Ya hay una Project Baseline en creación para este proyecto." });
            }
            return Xrm.Navigation.openForm(
                { entityName: "axz_projectbaseline", useQuickCreateForm: true },
                {
                    axz_projectid: projectId,
                    axz_projectidname: project.name,
                    axz_projectidtype: "msdyn_project"
                }
            ).then(function (opened) {
                if (opened && opened.savedEntityReference && formContext) {
                    Axazure.ProjectBaseline._refreshGrids(formContext);
                }
            });
        })
        .catch(function (error) {
            Xrm.Utility.closeProgressIndicator();
            var message = error && error.message ? error.message : "";
            if (message.toLowerCase().indexOf("cancel") >= 0) {
                return;
            }
            Xrm.Navigation.openAlertDialog({ text: message || "No se pudo abrir la Project Baseline." });
        });
};

Axazure.ProjectBaseline._project = function (primaryControl) {
    var form = Axazure.ProjectBaseline._formContext(primaryControl);
    if (form && form.data && form.data.entity && form.data.entity.getId()) {
        return { id: Axazure.ProjectBaseline._guid(form.data.entity.getId()), form: form, name: "" };
    }

    var page = Xrm.Utility.getPageContext ? Xrm.Utility.getPageContext() : null;
    var input = page && page.input;
    if (input && input.entityName === "msdyn_project" && input.entityId) {
        return { id: Axazure.ProjectBaseline._guid(input.entityId), form: form, name: "" };
    }

    var parameters = Xrm.Utility.getGlobalContext().getQueryStringParameters();
    if (parameters && parameters.id && parameters.etn === "msdyn_project") {
        return { id: Axazure.ProjectBaseline._guid(parameters.id), form: form, name: "" };
    }

    return null;
};

Axazure.ProjectBaseline._projectName = function (project) {
    if (project.form) {
        var nameAttribute = project.form.getAttribute("msdyn_subject");
        if (nameAttribute && nameAttribute.getValue()) {
            return Promise.resolve(nameAttribute.getValue());
        }
    }
    return Xrm.WebApi.retrieveRecord("msdyn_project", project.id, "?$select=msdyn_subject").then(function (record) {
        return record.msdyn_subject || "";
    });
};

Axazure.ProjectBaseline._guid = function (value) {
    return String(value || "").replace(/[{}]/g, "");
};

Axazure.ProjectBaseline._formContext = function (primaryControl) {
    try {
        if (primaryControl && primaryControl.data && primaryControl.data.entity) {
            return primaryControl;
        }
        if (primaryControl && primaryControl.getFormContext) {
            var form = primaryControl.getFormContext();
            if (form && form.data && form.data.entity) {
                return form;
            }
        }
    } catch (ignored) {
        return null;
    }
    return null;
};

Axazure.ProjectBaseline.lockProject = function (executionContext) {
    var formContext = executionContext.getFormContext();
    var project = formContext.getControl("axz_projectid");
    if (project) {
        project.setDisabled(true);
    }
};

Axazure.ProjectBaseline._ensureCanCreate = function () {
    return Xrm.WebApi.retrieveMultipleRecords(
        "privilege",
        "?$select=privilegeid&$filter=name eq 'prvCreateaxz_projectbaseline'"
    ).then(function (payload) {
        var privilege = payload.entities && payload.entities[0];
        if (!privilege) {
            throw new Error("No se ha encontrado el permiso de creación de Project Baselines.");
        }
        var privilegeId = privilege.privilegeid;
        var userId = Xrm.Utility.getGlobalContext().userSettings.userId.replace(/[{}]/g, "");
        return Xrm.WebApi.online.execute({
            entity: { entityType: "systemuser", id: userId },
            getMetadata: function () {
                return {
                    boundParameter: "entity",
                    parameterTypes: {
                        entity: { typeName: "mscrm.systemuser", structuralProperty: 5 }
                    },
                    operationType: 1,
                    operationName: "RetrieveUserPrivileges"
                };
            }
        }).then(function (response) {
            return response.json();
        }).then(function (body) {
            var roles = body.RolePrivileges || [];
            var allowed = roles.some(function (role) {
                return role.PrivilegeId && role.PrivilegeId.toLowerCase() === privilegeId.toLowerCase();
            });
            if (!allowed) {
                throw new Error("No tienes permiso para crear Project Baselines.");
            }
        });
    });
};

Axazure.ProjectBaseline._refreshGrids = function (formContext) {
    formContext.ui.controls.forEach(function (control) {
        if (control.getControlType && control.getControlType() === "subgrid" && control.getEntityName && control.getEntityName() === "axz_projectbaseline" && control.refresh) {
            control.refresh();
        }
    });
};
