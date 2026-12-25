using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;
using Microsoft.Xrm.Sdk.Query;

namespace EvmSchemaSetup;

internal sealed partial class SchemaSetup
{
    private const string Entity = "axz_evmopeningbalance";
    private const string ClosingEntity = "axz_evmclosing";
    private const string ProjectEntity = "msdyn_project";
    private const string ProjectFieldsSolution = "AXAZUREProjectFields";
    private const string SnapshotEntity = "axz_evmsnapshot";
    private const string SnapshotLineEntity = "axz_evmsnapshotline";
    private const string TaskEntity = "msdyn_projecttask";
    private const string RiskEntity = "msdyn_projectrisk";
    private const double ContractMoneyMax = 100000000000;
    private const double MoneyMin = -1000000000;
    private const double MoneyMax = 1000000000;
    private const int SnapshotSourceManual = 913640000;
    private const int SnapshotSourceAutomatic = 913640001;
    private const string SnapshotSourceKey = "snapshot.axz_source";

    private static readonly string[] SnapshotMoneyRangeColumns =
    {
        "axz_ac", "axz_aclabor", "axz_acmaterial", "axz_acexpense", "axz_acoutsidebaseline", "axz_bac", "axz_pv", "axz_ev", "axz_cv",
        "axz_sv", "axz_vac", "axz_etc", "axz_eac", "axz_eacbudget", "axz_eaccpi", "axz_eaccpispi", "axz_eacmanual"
    };

    private static readonly string[] SnapshotLineMoneyRangeColumns = { "axz_ac", "axz_bac", "axz_pv", "axz_ev", "axz_cv", "axz_sv" };

    /// <summary>New axz_evmsnapshot columns: logical name and label key (the description key is the label key + ".desc").</summary>
    private static readonly (string Name, string Key)[] SnapshotNewColumns =
    {
        ("axz_acopening", "axz_acopening"),
        ("axz_acprojectops", "axz_acprojectops"),
        ("axz_source", SnapshotSourceKey)
    };

    private bool _snapshotOk;
    private bool _snapshotLineOk;
    private bool _closingExists;
    private bool _projectSolutionOk;
    private int _widened;
    private int _described;

    private readonly IOrganizationService _service;
    private readonly string _solution;
    private readonly int _optionPrefix;
    private readonly bool _dryRun;
    private readonly bool _fixLabels;
    private int _created;
    private int _skipped;
    private int _errors;

    public SchemaSetup(IOrganizationService service, string solution, int optionPrefix, bool dryRun, bool fixLabels)
    {
        _service = service;
        _solution = solution;
        _optionPrefix = optionPrefix;
        _dryRun = dryRun;
        _fixLabels = fixLabels;
    }

    public int Run()
    {
        _snapshotOk = RequireTable(SnapshotEntity);
        _snapshotLineOk = RequireTable(SnapshotLineEntity);

        if (_fixLabels)
        {
            FixSnapshotLabels();
            return RunFixLabels();
        }

        _projectSolutionOk = SolutionExists(ProjectFieldsSolution);
        if (!_projectSolutionOk)
        {
            _errors++;
            Console.WriteLine($"ERROR: no existe la solución {ProjectFieldsSolution}");
        }

        CreateTable();
        CreateLookups();
        CreateColumns(Entity, OpeningBalanceColumns());
        CreateKey();
        CreateClosingTable();
        CreateColumns(ClosingEntity, ClosingColumns());
        CreateClosingKey();
        DescribeClosing();
        CreateColumns(ProjectEntity, ProjectColumns());
        CreateDashboardColumns();
        DescribeDashboardColumns();
        CreateSnapshotColumns();
        CreateSnapshotLineColumns();
        AddEacPlanOption();
        CreatePartialBaselineColumns();
        WidenMoneyRanges();
        Publish();

        Console.WriteLine($"RESUMEN: creados={_created}, omitidos={_skipped}, ampliados={_widened}, descripciones actualizadas={_described}, sin cambios={_unchanged}, "
            + $"dry-run={_planned}, avisos={_warnings}, errores={_errors}");
        return _errors > 0 ? 1 : 0;
    }

    // ---------- Pasos ----------

    private void CreateTable()
    {
        Step($"tabla {Entity}", () => EntityExists(Entity), () =>
        {
            StringAttributeMetadata primary = new()
            {
                SchemaName = "axz_name",
                RequiredLevel = Required(AttributeRequiredLevel.ApplicationRequired),
                MaxLength = 400,
                FormatName = StringFormatName.Text,
                DisplayName = L("axz_name")
            };
            EntityMetadata metadata = new()
            {
                SchemaName = Entity,
                DisplayName = L("entity.name"),
                DisplayCollectionName = L("entity.collection"),
                Description = L("entity.description"),
                OwnershipType = OwnershipTypes.UserOwned,
                IsAuditEnabled = new BooleanManagedProperty(true)
            };
            _service.Execute(new CreateEntityRequest
            {
                Entity = metadata,
                PrimaryAttribute = primary,
                HasNotes = false,
                HasActivities = false,
                SolutionUniqueName = _solution
            });
        });
    }

    private void CreateClosingTable()
    {
        _closingExists = EntityExists(ClosingEntity);
        Step($"tabla {ClosingEntity}", () => _closingExists, () =>
        {
            StringAttributeMetadata primary = new()
            {
                SchemaName = "axz_name",
                RequiredLevel = Required(AttributeRequiredLevel.ApplicationRequired),
                MaxLength = 100,
                FormatName = StringFormatName.Text,
                DisplayName = L("axz_name"),
                Description = L("closing.axz_name.desc")
            };
            EntityMetadata metadata = new()
            {
                SchemaName = ClosingEntity,
                DisplayName = L("closing.entity.name"),
                DisplayCollectionName = L("closing.entity.collection"),
                Description = L("closing.entity.description"),
                OwnershipType = OwnershipTypes.UserOwned,
                IsAuditEnabled = new BooleanManagedProperty(true)
            };
            _service.Execute(new CreateEntityRequest
            {
                Entity = metadata,
                PrimaryAttribute = primary,
                HasNotes = false,
                HasActivities = false,
                SolutionUniqueName = _solution
            });
            _closingExists = true;
        });
    }

    private void CreateClosingKey()
    {
        const string keyName = "axz_reportingmonthkey";
        Step($"clave {ClosingEntity}.{keyName}", () => _closingExists && KeyExists(ClosingEntity, keyName), () =>
        {
            _service.Execute(new CreateEntityKeyRequest
            {
                EntityName = ClosingEntity,
                EntityKey = new EntityKeyMetadata
                {
                    SchemaName = keyName,
                    DisplayName = L("closing.key.reportingmonth"),
                    KeyAttributes = new[] { "axz_reportingmonth" }
                },
                SolutionUniqueName = _solution
            });
        });
    }

    private void CreateLookups()
    {
        CreateLookup("axz_projectid", AttributeRequiredLevel.ApplicationRequired, ProjectEntity, "msdyn_projectid",
            "axz_msdyn_project_axz_evmopeningbalance_projectid", CascadeType.Cascade);
        CreateLookup("axz_projecttaskid", AttributeRequiredLevel.None, "msdyn_projecttask", "msdyn_projecttaskid",
            "axz_msdyn_projecttask_axz_evmopeningbalance_projecttaskid", CascadeType.RemoveLink);
    }

    private void CreateLookup(string name, AttributeRequiredLevel level, string target, string targetKey,
        string relationship, CascadeType deleteBehavior)
    {
        Step($"columna {Entity}.{name} (lookup -> {target})", () => AttributeExists(Entity, name), () =>
        {
            _service.Execute(new CreateOneToManyRequest
            {
                OneToManyRelationship = new OneToManyRelationshipMetadata
                {
                    SchemaName = relationship,
                    ReferencedEntity = target,
                    ReferencedAttribute = targetKey,
                    ReferencingEntity = Entity,
                    CascadeConfiguration = new CascadeConfiguration
                    {
                        Delete = deleteBehavior,
                        Assign = CascadeType.NoCascade,
                        Share = CascadeType.NoCascade,
                        Unshare = CascadeType.NoCascade,
                        Reparent = CascadeType.NoCascade,
                        Merge = CascadeType.NoCascade
                    }
                },
                Lookup = new LookupAttributeMetadata
                {
                    SchemaName = name,
                    DisplayName = L(name),
                    RequiredLevel = Required(level)
                },
                SolutionUniqueName = _solution
            });
        });
    }

    /// <summary>msdyn_project columns always go to ProjectFieldsSolution (skipped if it does not exist); the other tables use --solution.</summary>
    private void CreateColumns(string entity, List<AttributeMetadata> columns)
    {
        bool isProject = entity == ProjectEntity;
        if (isProject && !_projectSolutionOk) return;

        string solution = SolutionFor(entity);
        string createdSuffix = isProject ? $" ({ProjectFieldsSolution})" : string.Empty;
        foreach (AttributeMetadata column in columns)
        {
            string name = column.SchemaName;
            bool tableMissing = entity == ClosingEntity && !_closingExists;
            Step($"columna {entity}.{name}", () => !tableMissing && AttributeExists(entity, name), () =>
            {
                _service.Execute(new CreateAttributeRequest
                {
                    EntityName = entity,
                    Attribute = column,
                    SolutionUniqueName = solution
                });
            }, createdSuffix: createdSuffix);
        }
    }

    private string SolutionFor(string entityLogicalName) => entityLogicalName == ProjectEntity ? ProjectFieldsSolution : _solution;

    private bool SolutionExists(string uniqueName)
    {
        QueryExpression query = new("solution") { ColumnSet = new ColumnSet("uniquename"), TopCount = 1 };
        query.Criteria.AddCondition("uniquename", ConditionOperator.Equal, uniqueName);
        return _service.RetrieveMultiple(query).Entities.Count > 0;
    }

    private void CreateKey()
    {
        const string keyName = "axz_evmopeningbalance_project_task";
        Step($"clave {Entity}.{keyName}", () => KeyExists(Entity, keyName), () =>
        {
            _service.Execute(new CreateEntityKeyRequest
            {
                EntityName = Entity,
                EntityKey = new EntityKeyMetadata
                {
                    SchemaName = keyName,
                    DisplayName = L("key.project_task"),
                    KeyAttributes = new[] { "axz_projectid", "axz_mpptaskuniqueid" }
                },
                SolutionUniqueName = _solution
            });
        });
    }

    private void Publish()
    {
        if (_dryRun)
        {
            Console.WriteLine("DRY-RUN: publicación omitida");
            return;
        }

        try
        {
            string snapshot = _snapshotOk ? $"<entity>{SnapshotEntity}</entity>" : string.Empty;
            string snapshotLine = _snapshotLineOk ? $"<entity>{SnapshotLineEntity}</entity>" : string.Empty;
            string dashboard = $"<entity>{TaskEntity}</entity><entity>{RiskEntity}</entity>";
            if (EntityExists(BaselineEntity) && EntityExists(TaskBaselineEntity))
                dashboard += $"<entity>{BaselineEntity}</entity><entity>{TaskBaselineEntity}</entity>";
            _service.Execute(new PublishXmlRequest
            {
                ParameterXml = $"<importexportxml><entities><entity>{Entity}</entity><entity>{ClosingEntity}</entity><entity>{ProjectEntity}</entity>{dashboard}{snapshot}{snapshotLine}"
                    + "</entities></importexportxml>"
            });
            Console.WriteLine("PUBLICADO");
        }
        catch (Exception ex)
        {
            _errors++;
            Console.WriteLine($"ERROR: publicación: {Flatten(ex)}");
        }
    }

    // ---------- Descripciones de axz_evmclosing (tabla y columnas ya existentes) ----------

    private static readonly string[] ClosingDescribedColumns =
    {
        "axz_name", "axz_reportingmonth", "axz_closingdate", "axz_cutoffdate", "axz_status", "axz_executedon", "axz_projectcount",
        "axz_okcount", "axz_skippedcount", "axz_errorcount", "axz_log"
    };

    /// <summary>Updates only the Description of the table and its columns when it is empty or different.</summary>
    private void DescribeClosing()
    {
        if (!_closingExists) return;

        DescribeItem($"descripción tabla {ClosingEntity}", "closing.entity.description", () =>
        {
            EntityMetadata metadata = RetrieveEntity(ClosingEntity);
            return Labels.Differs(metadata.Description, "closing.entity.description") ? () =>
            {
                metadata.Description = L("closing.entity.description");
                _service.Execute(new UpdateEntityRequest { Entity = metadata, SolutionUniqueName = _solution, MergeLabels = true });
            } : null;
        });

        foreach (string name in ClosingDescribedColumns)
        {
            string key = $"closing.{name}.desc";
            DescribeItem($"descripción columna {ClosingEntity}.{name}", key, () =>
            {
                AttributeMetadata attribute = RetrieveAttribute(ClosingEntity, name);
                return Labels.Differs(attribute.Description, key) ? () =>
                {
                    attribute.Description = L(key);
                    _service.Execute(new UpdateAttributeRequest
                    {
                        EntityName = ClosingEntity,
                        Attribute = attribute,
                        SolutionUniqueName = _solution,
                        MergeLabels = true
                    });
                } : null;
            });
        }
    }

    /// <summary>Runs the check; if it returns an action the description differs (ACTUALIZADO / DRY-RUN), otherwise SIN CAMBIOS.</summary>
    private void DescribeItem(string description, string key, Func<Action?> check)
    {
        try
        {
            Action? update = check();
            if (update == null)
            {
                _unchanged++;
                Console.WriteLine($"SIN CAMBIOS: {description}");
                return;
            }

            if (_dryRun)
            {
                _planned++;
                Console.WriteLine($"DRY-RUN: se actualizaría {description}");
                return;
            }

            update();
            _described++;
            Console.WriteLine($"ACTUALIZADO: {description}");
        }
        catch (Exception ex)
        {
            _errors++;
            Console.WriteLine($"ERROR: {description}: {Flatten(ex)}");
        }
    }

    private EntityMetadata RetrieveEntity(string logicalName)
    {
        RetrieveEntityResponse response = (RetrieveEntityResponse)_service.Execute(new RetrieveEntityRequest
        {
            LogicalName = logicalName,
            EntityFilters = EntityFilters.Entity,
            RetrieveAsIfPublished = true
        });
        return response.EntityMetadata;
    }

    // ---------- axz_evmsnapshot / axz_evmsnapshotline (tablas existentes) ----------

    private bool RequireTable(string name)
    {
        if (EntityExists(name)) return true;

        _errors++;
        Console.WriteLine($"ERROR: no existe la tabla {name}");
        return false;
    }

    private bool ColumnPresent(string entity, string name)
    {
        if (AttributeExists(entity, name)) return true;

        _warnings++;
        Console.WriteLine($"AVISO: no existe la columna {entity}.{name}");
        return false;
    }

    private void CreateSnapshotColumns()
    {
        if (!_snapshotOk) return;

        foreach (AttributeMetadata column in SnapshotColumns())
        {
            string name = column.SchemaName;
            Step($"columna {SnapshotEntity}.{name}", () => AttributeExists(SnapshotEntity, name), () =>
            {
                _service.Execute(new CreateAttributeRequest
                {
                    EntityName = SnapshotEntity,
                    Attribute = column,
                    SolutionUniqueName = _solution
                });
            }, "SIN CAMBIOS");
        }
    }

    private List<AttributeMetadata> SnapshotColumns()
    {
        return new List<AttributeMetadata>
        {
            SnapshotMoney("axz_acopening"),
            SnapshotMoney("axz_acprojectops"),
            SnapshotSource(),
            // PMO OESIA 22/12/2026: EAC = AC + ETC of the plan, Earned Schedule in months, SCD / EAC_t / VAC_t.
            SnapshotMoney("axz_etcplan"),
            SnapshotMoney("axz_eacplan"),
            SnapshotMoney("axz_vacplan"),
            SnapshotMoney("axz_vaccpi"),
            // A.19 (24/12/2026): EV by cost type, so the panel shows CPI of labor and of material (EV / AC of the type).
            SnapshotMoney("axz_evlabor"),
            SnapshotMoney("axz_evmaterial"),
            SnapshotMonths("axz_esmonths"),
            SnapshotMonths("axz_atmonths"),
            SnapshotMonths("axz_svtmonths"),
            SnapshotMonths("axz_pdmonths"),
            SnapshotMonths("axz_eactmonths"),
            SnapshotMonths("axz_vactmonths"),
            SnapshotMonths("axz_eactesmonths"),
            SnapshotMonths("axz_vactesmonths"),
            SnapshotMonth("axz_scd"),
            SnapshotMonth("axz_eact"),
            SnapshotForecastJson()
        };
    }

    /// <summary>«Qué ha cambiado» phase 2 (25/12/2026): finish of the task (msdyn_scheduledend) at the closing, written by axz_CalculateEVM.
    /// It must exist before the AvancePM assembly that writes it is uploaded.</summary>
    private void CreateSnapshotLineColumns()
    {
        if (!_snapshotLineOk) return;

        AttributeMetadata column = Date("axz_plannedfinish", AttributeRequiredLevel.None, DateTimeFormat.DateOnly, DateTimeBehavior.DateOnly);
        column.Description = L("axz_plannedfinish.desc");
        Step($"columna {SnapshotLineEntity}.axz_plannedfinish", () => AttributeExists(SnapshotLineEntity, "axz_plannedfinish"), () =>
        {
            _service.Execute(new CreateAttributeRequest
            {
                EntityName = SnapshotLineEntity,
                Attribute = column,
                SolutionUniqueName = _solution
            });
        }, "SIN CAMBIOS");
    }

    /// <summary>Signed decimal in months (SV_t and VAC_t are negative when late).</summary>
    private static AttributeMetadata SnapshotMonths(string name) => new DecimalAttributeMetadata
    {
        SchemaName = name,
        DisplayName = L(name),
        Description = L($"{name}.desc"),
        RequiredLevel = Required(AttributeRequiredLevel.None),
        Precision = 4,
        MinValue = -100000m,
        MaxValue = 100000m
    };

    /// <summary>Monthly forecast after the cutoff for the S-curve: [{"month":"yyyy-MM","cost":n,"ev":n}].</summary>
    private static AttributeMetadata SnapshotForecastJson() => new MemoAttributeMetadata
    {
        SchemaName = "axz_forecastjson",
        DisplayName = L("axz_forecastjson"),
        Description = L("axz_forecastjson.desc"),
        RequiredLevel = Required(AttributeRequiredLevel.None),
        Format = StringFormat.TextArea,
        MaxLength = 100000
    };

    /// <summary>Month as a date only (first day of the month).</summary>
    private static AttributeMetadata SnapshotMonth(string name)
    {
        AttributeMetadata column = Date(name, AttributeRequiredLevel.None, DateTimeFormat.DateOnly, DateTimeBehavior.DateOnly);
        column.Description = L($"{name}.desc");
        return column;
    }

    // ---------- Partial baselines (PMO OESIA 22/12/2026, FDD 2.2 / 3.23 / 5.21) ----------

    private const string BaselineEntity = "axz_projectbaseline";
    private const string TaskBaselineEntity = "axz_projecttaskbaseline";

    /// <summary>Columns of the partial baseline on the baseline tables. They go to the solution that already holds axz_projectbaseline
    /// (found through solutioncomponent); if none is found, to --solution with a warning.</summary>
    private void CreatePartialBaselineColumns()
    {
        if (!EntityExists(BaselineEntity) || !EntityExists(TaskBaselineEntity))
        {
            _warnings++;
            Console.WriteLine($"AVISO: no existen {BaselineEntity} / {TaskBaselineEntity}: columnas de línea base parcial omitidas");
            return;
        }
        string solution = BaselineSolution();
        int first = _optionPrefix * 10000;
        var header = new List<AttributeMetadata>
        {
            BaselinePicklist("axz_baselinetype", first, 2, first),
            BaselinePicklist("axz_freezescope", first, 3, null),
            Baseline(new StringAttributeMetadata { SchemaName = "axz_changereference", MaxLength = 200, FormatName = StringFormatName.Text }),
            Baseline(new MemoAttributeMetadata { SchemaName = "axz_scopejson", MaxLength = 100000, Format = StringFormat.TextArea })
        };
        foreach (AttributeMetadata column in header)
            CreateColumnIn(BaselineEntity, column, solution);
        CreateLookupIn(BaselineEntity, "axz_parentbaselineid", BaselineEntity, "axz_projectbaselineid",
            "axz_projectbaseline_axz_projectbaseline_parentbaselineid", solution);
        CreateLookupIn(TaskBaselineEntity, "axz_frozeninbaselineid", BaselineEntity, "axz_projectbaselineid",
            "axz_projectbaseline_axz_projecttaskbaseline_frozeninbaselineid", solution);
        CreateColumnIn(TaskBaselineEntity, Baseline(new BooleanAttributeMetadata
        {
            SchemaName = "axz_iscarriedover",
            DefaultValue = false,
            OptionSet = new BooleanOptionSetMetadata(new OptionMetadata(L("pb.yes"), 1), new OptionMetadata(L("pb.no"), 0))
        }), solution);
    }

    private string BaselineSolution()
    {
        try
        {
            var metadata = ((RetrieveEntityResponse)_service.Execute(new RetrieveEntityRequest
            {
                LogicalName = BaselineEntity,
                EntityFilters = EntityFilters.Entity
            })).EntityMetadata;
            QueryExpression query = new("solutioncomponent") { ColumnSet = new ColumnSet("solutionid") };
            query.Criteria.AddCondition("objectid", ConditionOperator.Equal, metadata.MetadataId);
            query.Criteria.AddCondition("componenttype", ConditionOperator.Equal, 1);
            LinkEntity link = query.AddLink("solution", "solutionid", "solutionid");
            link.EntityAlias = "s";
            link.Columns = new ColumnSet("uniquename", "ismanaged");
            link.LinkCriteria.AddCondition("ismanaged", ConditionOperator.Equal, false);
            foreach (Entity row in _service.RetrieveMultiple(query).Entities)
            {
                string? name = row.GetAttributeValue<AliasedValue>("s.uniquename")?.Value as string;
                if (!string.IsNullOrEmpty(name) && name != "Default" && name != "Active" && name != "Basic")
                {
                    Console.WriteLine($"Solución de las líneas base: {name}");
                    return name!;
                }
            }
        }
        catch (Exception ex)
        {
            Console.WriteLine($"AVISO: no se pudo buscar la solución de {BaselineEntity}: {Flatten(ex)}");
        }
        _warnings++;
        Console.WriteLine($"AVISO: {BaselineEntity} no está en ninguna solución no administrada: columnas de línea base parcial en {_solution}");
        return _solution;
    }

    /// <summary>Display name "pb.&lt;name&gt;", description "pb.&lt;name&gt;.desc", not required.</summary>
    private static AttributeMetadata Baseline(AttributeMetadata column)
    {
        column.DisplayName = L($"pb.{column.SchemaName}");
        column.Description = L($"pb.{column.SchemaName}.desc");
        column.RequiredLevel = Required(AttributeRequiredLevel.None);
        return column;
    }

    /// <summary>Local picklist with options "pb.&lt;name&gt;.1..n" and values first, first+1...</summary>
    private static AttributeMetadata BaselinePicklist(string name, int first, int count, int? defaultValue)
    {
        var options = new OptionSetMetadata { IsGlobal = false, OptionSetType = OptionSetType.Picklist };
        for (int i = 0; i < count; i++)
            options.Options.Add(new OptionMetadata(L($"pb.{name}.{i + 1}"), first + i));
        var column = new PicklistAttributeMetadata { SchemaName = name, OptionSet = options };
        if (defaultValue.HasValue) column.DefaultFormValue = defaultValue.Value;
        return Baseline(column);
    }

    private void CreateColumnIn(string entity, AttributeMetadata column, string solution)
    {
        string name = column.SchemaName;
        Step($"columna {entity}.{name}", () => AttributeExists(entity, name), () =>
        {
            _service.Execute(new CreateAttributeRequest { EntityName = entity, Attribute = column, SolutionUniqueName = solution });
        }, createdSuffix: $" ({solution})");
    }

    private void CreateLookupIn(string entity, string name, string target, string targetKey, string relationship, string solution)
    {
        Step($"columna {entity}.{name} (lookup -> {target})", () => AttributeExists(entity, name), () =>
        {
            _service.Execute(new CreateOneToManyRequest
            {
                OneToManyRelationship = new OneToManyRelationshipMetadata
                {
                    SchemaName = relationship,
                    ReferencedEntity = target,
                    ReferencedAttribute = targetKey,
                    ReferencingEntity = entity,
                    CascadeConfiguration = new CascadeConfiguration
                    {
                        Delete = CascadeType.RemoveLink,
                        Assign = CascadeType.NoCascade,
                        Share = CascadeType.NoCascade,
                        Unshare = CascadeType.NoCascade,
                        Reparent = CascadeType.NoCascade,
                        Merge = CascadeType.NoCascade
                    }
                },
                Lookup = (LookupAttributeMetadata)Baseline(new LookupAttributeMetadata { SchemaName = name }),
                SolutionUniqueName = solution
            });
        }, createdSuffix: $" ({solution})");
    }

    /// <summary>Adds option 5 "AC + ETC (plan)" to axz_eacmethod (project and snapshot). Global option set: added once.</summary>
    private void AddEacPlanOption()
    {
        const int value = 5;
        var done = new HashSet<string>();
        foreach (string entity in new[] { ProjectEntity, SnapshotEntity })
        {
            if (entity == ProjectEntity && !_projectSolutionOk) continue;
            if (entity == SnapshotEntity && !_snapshotOk) continue;
            PicklistAttributeMetadata? pick = null;
            try
            {
                var resp = (RetrieveAttributeResponse)_service.Execute(new RetrieveAttributeRequest { EntityLogicalName = entity, LogicalName = "axz_eacmethod", RetrieveAsIfPublished = true });
                pick = resp.AttributeMetadata as PicklistAttributeMetadata;
            }
            catch (System.ServiceModel.FaultException<OrganizationServiceFault>) { }
            if (pick == null) { _warnings++; Console.WriteLine($"AVISO: {entity}.axz_eacmethod no existe o no es una opción"); continue; }
            bool global = pick.OptionSet.IsGlobal == true;
            if (global && !done.Add(pick.OptionSet.Name)) continue;
            Step($"opción {value} de {entity}.axz_eacmethod", () => pick.OptionSet.Options.Any(o => o.Value == value), () =>
            {
                var req = new InsertOptionValueRequest { Value = value, Label = L("eacmethod.plan"), SolutionUniqueName = SolutionFor(entity) };
                if (global) req.OptionSetName = pick.OptionSet.Name;
                else { req.EntityLogicalName = entity; req.AttributeLogicalName = "axz_eacmethod"; }
                _service.Execute(req);
            });
        }
    }

    private static AttributeMetadata SnapshotMoney(string name)
    {
        AttributeMetadata column = Money(name, AttributeRequiredLevel.None);
        column.Description = L($"{name}.desc");
        return column;
    }

    private static AttributeMetadata SnapshotSource() => new PicklistAttributeMetadata
    {
        SchemaName = "axz_source",
        DisplayName = L(SnapshotSourceKey),
        Description = L($"{SnapshotSourceKey}.desc"),
        RequiredLevel = Required(AttributeRequiredLevel.None),
        DefaultFormValue = SnapshotSourceManual,
        OptionSet = new OptionSetMetadata
        {
            IsGlobal = false,
            OptionSetType = OptionSetType.Picklist,
            Options =
            {
                new OptionMetadata(L($"{SnapshotSourceKey}.first"), SnapshotSourceManual),
                new OptionMetadata(L($"{SnapshotSourceKey}.second"), SnapshotSourceAutomatic)
            }
        }
    };

    private void WidenMoneyRanges()
    {
        if (_snapshotOk)
        {
            foreach (string name in SnapshotMoneyRangeColumns) WidenMoneyRange(SnapshotEntity, name);
        }

        if (_snapshotLineOk)
        {
            foreach (string name in SnapshotLineMoneyRangeColumns) WidenMoneyRange(SnapshotLineEntity, name);
        }
    }

    /// <summary>Reads the existing Money column and, only if its range is narrower than the target, changes just MinValue and MaxValue.</summary>
    private void WidenMoneyRange(string entity, string name)
    {
        string description = $"rango {entity}.{name}";
        try
        {
            if (!ColumnPresent(entity, name)) return;

            if (RetrieveAttribute(entity, name) is not MoneyAttributeMetadata money)
            {
                _warnings++;
                Console.WriteLine($"AVISO: la columna {entity}.{name} no es de tipo Money");
                return;
            }

            bool narrow = money.MinValue is null || money.MinValue > MoneyMin || money.MaxValue is null || money.MaxValue < MoneyMax;
            if (!narrow)
            {
                _unchanged++;
                Console.WriteLine($"SIN CAMBIOS: {description}");
                return;
            }

            if (_dryRun)
            {
                _planned++;
                Console.WriteLine($"DRY-RUN: se ampliaría {description} (min actual {money.MinValue})");
                return;
            }

            money.MinValue = MoneyMin;
            money.MaxValue = MoneyMax;
            _service.Execute(new UpdateAttributeRequest { EntityName = entity, Attribute = money, MergeLabels = true });
            _widened++;
            Console.WriteLine($"AMPLIADO: {description}");
        }
        catch (Exception ex)
        {
            _errors++;
            Console.WriteLine($"ERROR: {description}: {Flatten(ex)}");
        }
    }

    /// <summary>--fix-labels: labels and descriptions of the 3 new snapshot columns and the options of axz_source only.</summary>
    private void FixSnapshotLabels()
    {
        if (!_snapshotOk) return;

        foreach ((string name, string key) in SnapshotNewColumns)
        {
            if (!ColumnPresent(SnapshotEntity, name)) continue;

            FixItem($"columna {SnapshotEntity}.{name}", () =>
            {
                AttributeMetadata attribute = RetrieveAttribute(SnapshotEntity, name);
                if (!Labels.Differs(attribute.DisplayName, key) && !Labels.Differs(attribute.Description, $"{key}.desc")) return null;

                return () =>
                {
                    attribute.DisplayName = Labels.Make(key);
                    attribute.Description = Labels.Make($"{key}.desc");
                    _service.Execute(new UpdateAttributeRequest
                    {
                        EntityName = SnapshotEntity,
                        Attribute = attribute,
                        SolutionUniqueName = _solution,
                        MergeLabels = true
                    });
                };
            });
        }

        if (!ColumnPresent(SnapshotEntity, "axz_source")) return;

        FixSnapshotOption(SnapshotSourceManual, $"{SnapshotSourceKey}.first");
        FixSnapshotOption(SnapshotSourceAutomatic, $"{SnapshotSourceKey}.second");
    }

    private void FixSnapshotOption(int value, string key)
    {
        FixItem($"opción {SnapshotEntity}.axz_source={value}", () =>
        {
            PicklistAttributeMetadata attribute = (PicklistAttributeMetadata)RetrieveAttribute(SnapshotEntity, "axz_source");
            OptionMetadata? option = attribute.OptionSet.Options.FirstOrDefault(o => o.Value == value);
            if (option == null) throw new InvalidOperationException($"no existe la opción con valor {value}");
            if (!Labels.Differs(option.Label, key)) return null;

            return () => _service.Execute(new UpdateOptionValueRequest
            {
                EntityLogicalName = SnapshotEntity,
                AttributeLogicalName = "axz_source",
                Value = value,
                Label = Labels.Make(key),
                SolutionUniqueName = _solution,
                MergeLabels = true
            });
        });
    }

    // ---------- Definiciones de columnas ----------

    private List<AttributeMetadata> OpeningBalanceColumns()
    {
        return new List<AttributeMetadata>
        {
            Int("axz_mpptaskuniqueid", AttributeRequiredLevel.ApplicationRequired),
            Str("axz_outlinenumber", 100),
            Str("axz_taskname", 400),
            Money("axz_actualcost", AttributeRequiredLevel.ApplicationRequired),
            Money("axz_actuallaborcost", AttributeRequiredLevel.None),
            Money("axz_actualmaterialcost", AttributeRequiredLevel.None),
            Money("axz_actualfixedcost", AttributeRequiredLevel.None),
            Dec("axz_actualwork", 1000000000m),
            Dec("axz_percentcomplete", 100m),
            Date("axz_cutoffdate", AttributeRequiredLevel.ApplicationRequired, DateTimeFormat.DateOnly, DateTimeBehavior.DateOnly),
            Source(),
            Str("axz_sourcefile", 400)
        };
    }

    private static List<AttributeMetadata> ClosingColumns()
    {
        const AttributeRequiredLevel required = AttributeRequiredLevel.ApplicationRequired;
        const AttributeRequiredLevel optional = AttributeRequiredLevel.None;
        const DateTimeFormat dateOnly = DateTimeFormat.DateOnly;
        DateTimeBehavior dateOnlyBehavior = DateTimeBehavior.DateOnly;
        return new List<AttributeMetadata>
        {
            Described(Date("axz_reportingmonth", required, dateOnly, dateOnlyBehavior, "closing.axz_reportingmonth")),
            Described(Date("axz_closingdate", required, dateOnly, dateOnlyBehavior, "closing.axz_closingdate")),
            Described(Date("axz_cutoffdate", required, dateOnly, dateOnlyBehavior, "closing.axz_cutoffdate")),
            ClosingStatus(),
            Described(Date("axz_executedon", optional, DateTimeFormat.DateAndTime, DateTimeBehavior.UserLocal, "closing.axz_executedon")),
            Described(Int("axz_projectcount", optional, "closing.axz_projectcount")),
            Described(Int("axz_okcount", optional, "closing.axz_okcount")),
            Described(Int("axz_skippedcount", optional, "closing.axz_skippedcount")),
            Described(Int("axz_errorcount", optional, "closing.axz_errorcount")),
            new MemoAttributeMetadata
            {
                SchemaName = "axz_log",
                DisplayName = L("closing.axz_log"),
                Description = L("closing.axz_log.desc"),
                RequiredLevel = Required(AttributeRequiredLevel.None),
                Format = StringFormat.TextArea,
                MaxLength = 100000
            }
        };
    }

    private static AttributeMetadata ClosingStatus() => new PicklistAttributeMetadata
    {
        SchemaName = "axz_status",
        DisplayName = L("closing.axz_status"),
        Description = L("closing.axz_status.desc"),
        RequiredLevel = Required(AttributeRequiredLevel.ApplicationRequired),
        DefaultFormValue = 913640000,
        OptionSet = new OptionSetMetadata
        {
            IsGlobal = false,
            OptionSetType = OptionSetType.Picklist,
            Options =
            {
                new OptionMetadata(L("closing.axz_status.pending"), 913640000),
                new OptionMetadata(L("closing.axz_status.inprogress"), 913640001),
                new OptionMetadata(L("closing.axz_status.completed"), 913640002),
                new OptionMetadata(L("closing.axz_status.completederrors"), 913640003)
            }
        }
    };

    private static List<AttributeMetadata> ProjectColumns()
    {
        return new List<AttributeMetadata>
        {
            Date("axz_evmopeningdate", AttributeRequiredLevel.None, DateTimeFormat.DateOnly, DateTimeBehavior.DateOnly),
            Date("axz_evmignoreactualsuntil", AttributeRequiredLevel.None, DateTimeFormat.DateAndTime, DateTimeBehavior.TimeZoneIndependent),
            Money("axz_evmopeningactualcost", AttributeRequiredLevel.None)
        };
    }

    // ---------- Columnas del PCF EVM Dashboard (tablas existentes de Project Operations) ----------

    /// <summary>Creates the dashboard columns in msdyn_project, msdyn_projectrisk and msdyn_projecttask (skips the ones that already exist).</summary>
    private void CreateDashboardColumns()
    {
        foreach (IGrouping<string, (string Entity, string Key, AttributeMetadata Column)> group in DashboardColumns().GroupBy(c => c.Entity))
        {
            if (!RequireTable(group.Key)) continue;

            CreateColumns(group.Key, group.Select(c => c.Column).ToList());
        }
    }

    /// <summary>Updates only the Description of the dashboard columns that already exist when it is empty or different.</summary>
    private void DescribeDashboardColumns()
    {
        foreach ((string entity, string key, AttributeMetadata column) in DashboardColumns())
        {
            string name = column.SchemaName;
            string descriptionKey = $"{key}.desc";
            if (entity == ProjectEntity && !_projectSolutionOk) continue;
            if (!AttributeExists(entity, name)) continue;

            DescribeItem($"descripción columna {entity}.{name}", descriptionKey, () =>
            {
                AttributeMetadata attribute = RetrieveAttribute(entity, name);
                return Labels.Differs(attribute.Description, descriptionKey) ? () =>
                {
                    attribute.Description = L(descriptionKey);
                    _service.Execute(new UpdateAttributeRequest
                    {
                        EntityName = entity,
                        Attribute = attribute,
                        SolutionUniqueName = SolutionFor(entity),
                        MergeLabels = true
                    });
                } : null;
            });
        }
    }

    private static List<(string Entity, string Key, AttributeMetadata Column)> DashboardColumns()
    {
        return new List<(string Entity, string Key, AttributeMetadata Column)>
        {
            (ProjectEntity, "project.axz_contractprice", DashboardMoney("axz_contractprice", "project.axz_contractprice")),
            (ProjectEntity, "project.axz_reserve", DashboardMoney("axz_reserve", "project.axz_reserve")),
            (ProjectEntity, "project.axz_contractnumber", DashboardText("axz_contractnumber", "project.axz_contractnumber", 100)),
            (ProjectEntity, "project.axz_contractsigndate", DashboardDate("axz_contractsigndate", "project.axz_contractsigndate")),
            (RiskEntity, "risk.axz_isshowstopper", DashboardShowstopper()),
            (TaskEntity, "task.axz_contractualdate", DashboardDate("axz_contractualdate", "task.axz_contractualdate"))
        };
    }

    private static AttributeMetadata DashboardMoney(string name, string key) => new MoneyAttributeMetadata
    {
        SchemaName = name,
        DisplayName = L(key),
        Description = L($"{key}.desc"),
        RequiredLevel = Required(AttributeRequiredLevel.None),
        MinValue = 0,
        MaxValue = ContractMoneyMax,
        Precision = 2,
        PrecisionSource = 0
    };

    private static AttributeMetadata DashboardText(string name, string key, int maxLength) => new StringAttributeMetadata
    {
        SchemaName = name,
        DisplayName = L(key),
        Description = L($"{key}.desc"),
        RequiredLevel = Required(AttributeRequiredLevel.None),
        MaxLength = maxLength,
        FormatName = StringFormatName.Text
    };

    private static AttributeMetadata DashboardDate(string name, string key) => new DateTimeAttributeMetadata
    {
        SchemaName = name,
        DisplayName = L(key),
        Description = L($"{key}.desc"),
        RequiredLevel = Required(AttributeRequiredLevel.None),
        Format = DateTimeFormat.DateOnly,
        DateTimeBehavior = DateTimeBehavior.DateOnly
    };

    private static AttributeMetadata DashboardShowstopper()
    {
        const string key = "risk.axz_isshowstopper";
        return new BooleanAttributeMetadata
        {
            SchemaName = "axz_isshowstopper",
            DisplayName = L(key),
            Description = L($"{key}.desc"),
            RequiredLevel = Required(AttributeRequiredLevel.None),
            DefaultValue = false,
            OptionSet = new BooleanOptionSetMetadata(new OptionMetadata(L($"{key}.yes"), 1), new OptionMetadata(L($"{key}.no"), 0))
        };
    }

    private AttributeMetadata Source()
    {
        int first = _optionPrefix * 10000;
        return new PicklistAttributeMetadata
        {
            SchemaName = "axz_source",
            DisplayName = L("axz_source"),
            RequiredLevel = Required(AttributeRequiredLevel.ApplicationRequired),
            DefaultFormValue = first,
            OptionSet = new OptionSetMetadata
            {
                IsGlobal = false,
                OptionSetType = OptionSetType.Picklist,
                Options =
                {
                    new OptionMetadata(L("axz_source.first"), first),
                    new OptionMetadata(L("axz_source.second"), first + 1)
                }
            }
        };
    }

    /// <summary>Sets the description of a closing column from its "closing.<name>.desc" label.</summary>
    private static AttributeMetadata Described(AttributeMetadata column)
    {
        column.Description = L($"closing.{column.SchemaName}.desc");
        return column;
    }

    private static AttributeMetadata Str(string name, int maxLength) => new StringAttributeMetadata
    {
        SchemaName = name,
        DisplayName = L(name),
        RequiredLevel = Required(AttributeRequiredLevel.None),
        MaxLength = maxLength,
        FormatName = StringFormatName.Text
    };

    private static AttributeMetadata Int(string name, AttributeRequiredLevel level, string? labelKey = null) => new IntegerAttributeMetadata
    {
        SchemaName = name,
        DisplayName = L(labelKey ?? name),
        RequiredLevel = Required(level),
        Format = IntegerFormat.None,
        MinValue = 0,
        MaxValue = int.MaxValue
    };

    private static AttributeMetadata Money(string name, AttributeRequiredLevel level) => new MoneyAttributeMetadata
    {
        SchemaName = name,
        DisplayName = L(name),
        RequiredLevel = Required(level),
        MinValue = -1000000000,
        MaxValue = 1000000000,
        Precision = 2,
        PrecisionSource = 0
    };

    private static AttributeMetadata Dec(string name, decimal max) => new DecimalAttributeMetadata
    {
        SchemaName = name,
        DisplayName = L(name),
        RequiredLevel = Required(AttributeRequiredLevel.None),
        Precision = 2,
        MinValue = 0m,
        MaxValue = max
    };

    private static AttributeMetadata Date(string name, AttributeRequiredLevel level, DateTimeFormat format,
        DateTimeBehavior behavior, string? labelKey = null) => new DateTimeAttributeMetadata
    {
        SchemaName = name,
        DisplayName = L(labelKey ?? name),
        RequiredLevel = Required(level),
        Format = format,
        DateTimeBehavior = behavior
    };

    // ---------- Utilidades ----------

    private static Label L(string key) => Labels.Make(key);

    private static AttributeRequiredLevelManagedProperty Required(AttributeRequiredLevel level) => new(level);

    private void Step(string description, Func<bool> exists, Action create, string existsLabel = "OMITIDO (ya existe)",
        string createdSuffix = "")
    {
        try
        {
            if (exists())
            {
                _skipped++;
                Console.WriteLine($"{existsLabel}: {description}");
                return;
            }

            if (_dryRun)
            {
                Console.WriteLine($"DRY-RUN: se crearía {description}");
                return;
            }

            create();
            _created++;
            Console.WriteLine($"CREADO: {description}{createdSuffix}");
        }
        catch (Exception ex)
        {
            _errors++;
            Console.WriteLine($"ERROR: {description}: {Flatten(ex)}");
        }
    }

    private bool EntityExists(string logicalName)
    {
        try
        {
            _service.Execute(new RetrieveEntityRequest
            {
                LogicalName = logicalName,
                EntityFilters = EntityFilters.Entity,
                RetrieveAsIfPublished = true
            });
            return true;
        }
        catch (System.ServiceModel.FaultException<OrganizationServiceFault>)
        {
            return false;
        }
    }

    private bool AttributeExists(string entity, string logicalName)
    {
        try
        {
            _service.Execute(new RetrieveAttributeRequest
            {
                EntityLogicalName = entity,
                LogicalName = logicalName,
                RetrieveAsIfPublished = true
            });
            return true;
        }
        catch (System.ServiceModel.FaultException<OrganizationServiceFault>)
        {
            return false;
        }
    }

    private bool KeyExists(string entity, string keyName)
    {
        try
        {
            _service.Execute(new RetrieveEntityKeyRequest
            {
                EntityLogicalName = entity,
                LogicalName = keyName,
                RetrieveAsIfPublished = true
            });
            return true;
        }
        catch (System.ServiceModel.FaultException<OrganizationServiceFault>)
        {
            return false;
        }
    }

    private static string Flatten(Exception ex) => ex.Message.ReplaceLineEndings(" ");
}
