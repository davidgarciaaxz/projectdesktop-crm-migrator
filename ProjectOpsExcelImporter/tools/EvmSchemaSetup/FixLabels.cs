using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;

namespace EvmSchemaSetup;

internal sealed partial class SchemaSetup
{
    private static readonly string[] OpeningBalanceColumnNames =
    {
        "axz_name", "axz_projectid", "axz_projecttaskid", "axz_mpptaskuniqueid", "axz_outlinenumber", "axz_taskname", "axz_actualcost",
        "axz_actuallaborcost", "axz_actualmaterialcost", "axz_actualfixedcost", "axz_actualwork", "axz_percentcomplete", "axz_cutoffdate",
        "axz_source", "axz_sourcefile"
    };

    private static readonly string[] ProjectColumnNames = { "axz_evmopeningdate", "axz_evmignoreactualsuntil", "axz_evmopeningactualcost" };

    private int _updated;
    private int _unchanged;
    private int _planned;
    private int _warnings;

    private int RunFixLabels()
    {
        FixEntityLabels();
        foreach (string name in OpeningBalanceColumnNames) FixAttributeLabel(Entity, name);
        FixOptionLabels();
        FixKeyLabel();
        foreach (string name in ProjectColumnNames) FixAttributeLabel(ProjectEntity, name);
        Publish();

        Console.WriteLine($"RESUMEN: actualizados={_updated}, sin cambios={_unchanged}, dry-run={_planned}, avisos={_warnings}, errores={_errors}");
        return _errors > 0 ? 1 : 0;
    }

    /// <summary>The check returns the update action, or null when the labels are already correct.</summary>
    private void FixItem(string description, Func<Action?> check)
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
            _updated++;
            Console.WriteLine($"ACTUALIZADO: {description}");
        }
        catch (Exception ex)
        {
            _errors++;
            Console.WriteLine($"ERROR: {description}: {Flatten(ex)}");
        }
    }

    private void FixEntityLabels()
    {
        FixItem($"tabla {Entity}", () =>
        {
            RetrieveEntityResponse response = (RetrieveEntityResponse)_service.Execute(new RetrieveEntityRequest
            {
                LogicalName = Entity,
                EntityFilters = EntityFilters.Entity,
                RetrieveAsIfPublished = true
            });
            EntityMetadata metadata = response.EntityMetadata;
            bool differs = Labels.Differs(metadata.DisplayName, "entity.name")
                || Labels.Differs(metadata.DisplayCollectionName, "entity.collection")
                || Labels.Differs(metadata.Description, "entity.description");
            if (!differs) return null;

            return () =>
            {
                metadata.DisplayName = Labels.Make("entity.name");
                metadata.DisplayCollectionName = Labels.Make("entity.collection");
                metadata.Description = Labels.Make("entity.description");
                _service.Execute(new UpdateEntityRequest { Entity = metadata, SolutionUniqueName = SolutionFor(metadata.LogicalName), MergeLabels = true });
            };
        });
    }

    private void FixAttributeLabel(string entity, string name)
    {
        FixItem($"columna {entity}.{name}", () =>
        {
            AttributeMetadata attribute = RetrieveAttribute(entity, name);
            if (!Labels.Differs(attribute.DisplayName, name)) return null;

            return () =>
            {
                attribute.DisplayName = Labels.Make(name);
                _service.Execute(new UpdateAttributeRequest
                {
                    EntityName = entity,
                    Attribute = attribute,
                    SolutionUniqueName = SolutionFor(entity),
                    MergeLabels = true
                });
            };
        });
    }

    private void FixOptionLabels()
    {
        int first = _optionPrefix * 10000;
        FixOption(first, "axz_source.first");
        FixOption(first + 1, "axz_source.second");
    }

    private void FixOption(int value, string key)
    {
        FixItem($"opción {Entity}.axz_source={value}", () =>
        {
            PicklistAttributeMetadata attribute = (PicklistAttributeMetadata)RetrieveAttribute(Entity, "axz_source");
            OptionMetadata? option = attribute.OptionSet.Options.FirstOrDefault(o => o.Value == value);
            if (option == null) throw new InvalidOperationException($"no existe la opción con valor {value}");
            if (!Labels.Differs(option.Label, key)) return null;

            return () => _service.Execute(new UpdateOptionValueRequest
            {
                EntityLogicalName = Entity,
                AttributeLogicalName = "axz_source",
                Value = value,
                Label = Labels.Make(key),
                SolutionUniqueName = SolutionFor(Entity),
                MergeLabels = true
            });
        });
    }

    private void FixKeyLabel()
    {
        const string keyName = "axz_evmopeningbalance_project_task";
        string description = $"clave {Entity}.{keyName}";
        try
        {
            RetrieveEntityKeyResponse response = (RetrieveEntityKeyResponse)_service.Execute(new RetrieveEntityKeyRequest
            {
                EntityLogicalName = Entity,
                LogicalName = keyName,
                RetrieveAsIfPublished = true
            });
            if (Labels.Differs(response.EntityKeyMetadata.DisplayName, "key.project_task"))
            {
                _warnings++;
                Console.WriteLine($"AVISO: etiqueta de clave no modificable: {description}");
            }
            else
            {
                _unchanged++;
                Console.WriteLine($"SIN CAMBIOS: {description}");
            }
        }
        catch (Exception ex)
        {
            _errors++;
            Console.WriteLine($"ERROR: {description}: {Flatten(ex)}");
        }
    }

    private AttributeMetadata RetrieveAttribute(string entity, string name)
    {
        RetrieveAttributeResponse response = (RetrieveAttributeResponse)_service.Execute(new RetrieveAttributeRequest
        {
            EntityLogicalName = entity,
            LogicalName = name,
            RetrieveAsIfPublished = true
        });
        return response.AttributeMetadata;
    }
}
