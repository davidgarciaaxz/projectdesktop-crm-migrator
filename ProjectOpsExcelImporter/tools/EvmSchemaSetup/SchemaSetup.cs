using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;

namespace EvmSchemaSetup;

internal sealed partial class SchemaSetup
{
    private const string Entity = "axz_evmopeningbalance";
    private const string ProjectEntity = "msdyn_project";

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
        if (_fixLabels) return RunFixLabels();

        CreateTable();
        CreateLookups();
        CreateColumns(Entity, OpeningBalanceColumns());
        CreateKey();
        CreateColumns(ProjectEntity, ProjectColumns());
        Publish();

        Console.WriteLine($"RESUMEN: creados={_created}, omitidos={_skipped}, errores={_errors}");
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

    private void CreateColumns(string entity, List<AttributeMetadata> columns)
    {
        foreach (AttributeMetadata column in columns)
        {
            string name = column.SchemaName;
            Step($"columna {entity}.{name}", () => AttributeExists(entity, name), () =>
            {
                _service.Execute(new CreateAttributeRequest
                {
                    EntityName = entity,
                    Attribute = column,
                    SolutionUniqueName = _solution
                });
            });
        }
    }

    private void CreateKey()
    {
        const string keyName = "axz_evmopeningbalance_project_task";
        Step($"clave {Entity}.{keyName}", () => KeyExists(keyName), () =>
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
            _service.Execute(new PublishXmlRequest
            {
                ParameterXml = $"<importexportxml><entities><entity>{Entity}</entity><entity>{ProjectEntity}</entity></entities></importexportxml>"
            });
            Console.WriteLine("PUBLICADO");
        }
        catch (Exception ex)
        {
            _errors++;
            Console.WriteLine($"ERROR: publicación: {Flatten(ex)}");
        }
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

    private static List<AttributeMetadata> ProjectColumns()
    {
        return new List<AttributeMetadata>
        {
            Date("axz_evmopeningdate", AttributeRequiredLevel.None, DateTimeFormat.DateOnly, DateTimeBehavior.DateOnly),
            Date("axz_evmignoreactualsuntil", AttributeRequiredLevel.None, DateTimeFormat.DateAndTime, DateTimeBehavior.TimeZoneIndependent),
            Money("axz_evmopeningactualcost", AttributeRequiredLevel.None)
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

    private static AttributeMetadata Str(string name, int maxLength) => new StringAttributeMetadata
    {
        SchemaName = name,
        DisplayName = L(name),
        RequiredLevel = Required(AttributeRequiredLevel.None),
        MaxLength = maxLength,
        FormatName = StringFormatName.Text
    };

    private static AttributeMetadata Int(string name, AttributeRequiredLevel level) => new IntegerAttributeMetadata
    {
        SchemaName = name,
        DisplayName = L(name),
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
        DateTimeBehavior behavior) => new DateTimeAttributeMetadata
    {
        SchemaName = name,
        DisplayName = L(name),
        RequiredLevel = Required(level),
        Format = format,
        DateTimeBehavior = behavior
    };

    // ---------- Utilidades ----------

    private static Label L(string key) => Labels.Make(key);

    private static AttributeRequiredLevelManagedProperty Required(AttributeRequiredLevel level) => new(level);

    private void Step(string description, Func<bool> exists, Action create)
    {
        try
        {
            if (exists())
            {
                _skipped++;
                Console.WriteLine($"OMITIDO (ya existe): {description}");
                return;
            }

            if (_dryRun)
            {
                Console.WriteLine($"DRY-RUN: se crearía {description}");
                return;
            }

            create();
            _created++;
            Console.WriteLine($"CREADO: {description}");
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

    private bool KeyExists(string keyName)
    {
        try
        {
            _service.Execute(new RetrieveEntityKeyRequest
            {
                EntityLogicalName = Entity,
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
