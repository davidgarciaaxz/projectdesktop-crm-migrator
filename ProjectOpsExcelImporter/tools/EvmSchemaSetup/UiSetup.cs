using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;
using Microsoft.Xrm.Sdk.Query;

namespace EvmSchemaSetup;

/// <summary>--ui: default public view, quick find view and main form of the tables declared in UiDefinitions.</summary>
internal sealed class UiSetup
{
    private const int English = 1033;
    private const int EntityComponent = 1;
    private const int SavedQueryComponent = 26;
    private const int SystemFormComponent = 60;
    private const string BackupFolder = @"C:\OESIA\Salida\evmref\ui-backup";
    private const string MainFormName = "Information";
    private const string SubgridClassId = "{E7A81278-8635-4d9e-8D4D-59480B391C5B}";

    private static readonly Regex GuidPattern = new("[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}");

    private readonly IOrganizationService _service;
    private readonly string _solution;
    private readonly bool _dryRun;
    private readonly Dictionary<string, Guid> _defaultViewIds = new();
    private readonly Dictionary<string, Guid> _entityIds = new();
    private readonly HashSet<string> _warned = new();
    private readonly string _timestamp = DateTime.Now.ToString("yyyyMMddHHmmss");
    private Guid _solutionId;
    private int _updated;
    private int _unchanged;
    private int _planned;
    private int _warnings;
    private int _errors;

    public UiSetup(IOrganizationService service, string solution, bool dryRun)
    {
        _service = service;
        _solution = solution;
        _dryRun = dryRun;
    }

    public int Run()
    {
        QueryExpression query = new("solution") { ColumnSet = new ColumnSet("solutionid"), TopCount = 1 };
        query.Criteria.AddCondition("uniquename", ConditionOperator.Equal, _solution);
        Entity? solution = _service.RetrieveMultiple(query).Entities.FirstOrDefault();
        if (solution == null)
        {
            Console.WriteLine($"ERROR: la solución '{_solution}' no existe.");
            return 1;
        }

        _solutionId = solution.Id;
        foreach (UiTable table in UiDefinitions.All) ProcessTable(table);

        Publish();
        Console.WriteLine($"RESUMEN: actualizados={_updated}, sin cambios={_unchanged}, dry-run={_planned}, avisos={_warnings}, errores={_errors}");
        return _errors > 0 ? 1 : 0;
    }

    private void ProcessTable(UiTable def)
    {
        TableContext ctx;
        try
        {
            RetrieveEntityResponse response = (RetrieveEntityResponse)_service.Execute(new RetrieveEntityRequest
            {
                LogicalName = def.Name,
                EntityFilters = EntityFilters.Attributes | EntityFilters.Relationships,
                RetrieveAsIfPublished = true
            });
            EntityMetadata meta = response.EntityMetadata;
            if (meta.IsManaged == true)
            {
                Error($"{def.Name}: la tabla es administrada; no se modifica");
                return;
            }

            if (meta.ObjectTypeCode == null || string.IsNullOrEmpty(meta.PrimaryNameAttribute) || string.IsNullOrEmpty(meta.PrimaryIdAttribute))
            {
                Error($"{def.Name}: faltan ObjectTypeCode, PrimaryNameAttribute o PrimaryIdAttribute en los metadatos");
                return;
            }

            ctx = new TableContext(def, meta);
        }
        catch (Exception ex)
        {
            Error($"{def.Name}: {Flatten(ex)}");
            return;
        }

        ProcessView(ctx, false);
        ProcessView(ctx, true);
        ProcessForm(ctx);
    }

    // ---------- Vistas ----------

    private void ProcessView(TableContext ctx, bool quickFind)
    {
        string kind = quickFind ? "búsqueda" : "vista";
        try
        {
            Entity? view = FindView(ctx.Name, quickFind);
            if (view == null)
            {
                Error($"{ctx.Name} {kind}: no existe la vista");
                return;
            }

            if (!quickFind) _defaultViewIds[ctx.Name] = view.Id;
            if (view.GetAttributeValue<bool?>("ismanaged") == true)
            {
                Error($"{ctx.Name} {kind}: la vista es administrada; no se modifica");
                return;
            }

            List<AttributeMetadata> columns = ctx.Existing(ctx.Def.ViewColumns, this);
            string fetch = BuildFetch(ctx, columns, quickFind, view.Id);
            string layout = BuildLayout(ctx, columns);
            string currentFetch = view.GetAttributeValue<string>("fetchxml") ?? string.Empty;
            string currentLayout = view.GetAttributeValue<string>("layoutxml") ?? string.Empty;
            bool nameChanged = !quickFind && !string.Equals(view.GetAttributeValue<string>("name"), ctx.Def.ViewName, StringComparison.Ordinal);
            bool changed = nameChanged || !SameXml(currentFetch, fetch) || !SameXml(currentLayout, layout);

            if (changed)
            {
                XElement backup = new("savedquery", new XAttribute("name", view.GetAttributeValue<string>("name") ?? string.Empty),
                    new XElement("fetchxml", ToContent(currentFetch)), new XElement("layoutxml", ToContent(currentLayout)));
                Backup(ctx.Name, quickFind ? "quickfind" : "view", view.Id, backup);
            }

            if (quickFind)
            {
                Directory.CreateDirectory(BackupFolder);
                File.WriteAllText(Path.Combine(BackupFolder, $"{ctx.Name}.quickfind.proposed.xml"),
                    fetch + Environment.NewLine + "<!-- LAYOUTXML -->" + Environment.NewLine + layout, Encoding.UTF8);
            }

            Entity update = new("savedquery", view.Id);
            update["savedqueryid"] = view.Id;
            if (quickFind)
            {
                update["returnedtypecode"] = ctx.Name;
                update["querytype"] = 4;
            }

            if (!quickFind) update["name"] = ctx.Def.ViewName;
            update["fetchxml"] = fetch;
            update["layoutxml"] = layout;

            Entity? fallback = null;
            if (quickFind)
            {
                fallback = new Entity("savedquery", view.Id);
                fallback["savedqueryid"] = view.Id;
                fallback["layoutxml"] = layout;
            }

            Finish(ctx.Name, kind, view.Id, SavedQueryComponent, changed, update, fallback);
        }
        catch (Exception ex)
        {
            Error($"{ctx.Name} {kind}: {Flatten(ex)}");
        }
    }

    private Entity? FindView(string table, bool quickFind)
    {
        QueryExpression query = new("savedquery")
        {
            ColumnSet = new ColumnSet("savedqueryid", "name", "fetchxml", "layoutxml", "ismanaged"),
            TopCount = 1
        };
        query.Criteria.AddCondition("returnedtypecode", ConditionOperator.Equal, table);
        query.Criteria.AddCondition("querytype", ConditionOperator.Equal, quickFind ? 4 : 0);
        if (!quickFind) query.Criteria.AddCondition("isdefault", ConditionOperator.Equal, true);
        query.AddOrder("createdon", OrderType.Ascending);
        return _service.RetrieveMultiple(query).Entities.FirstOrDefault();
    }

    private string BuildFetch(TableContext ctx, List<AttributeMetadata> columns, bool quickFind, Guid viewId)
    {
        XElement entity = new("entity", new XAttribute("name", ctx.Name));
        foreach (AttributeMetadata column in columns) entity.Add(new XElement("attribute", new XAttribute("name", column.LogicalName)));
        if (!columns.Any(c => c.LogicalName == ctx.PrimaryId)) entity.Add(new XElement("attribute", new XAttribute("name", ctx.PrimaryId)));

        List<AttributeMetadata> order = ctx.Existing(new[] { ctx.Def.OrderColumn }, this);
        if (order.Count > 0)
        {
            entity.Add(new XElement("order", new XAttribute("attribute", order[0].LogicalName),
                new XAttribute("descending", ctx.Def.OrderDescending ? "true" : "false")));
        }

        entity.Add(new XElement("filter", new XAttribute("type", "and"),
            new XElement("condition", new XAttribute("attribute", "statecode"), new XAttribute("operator", "eq"), new XAttribute("value", "0"))));

        if (quickFind)
        {
            XElement search = new("filter", new XAttribute("type", "or"), new XAttribute("isquickfindfields", "1"));
            foreach (AttributeMetadata column in ctx.Existing(ctx.Def.SearchColumns, this))
            {
                if (column.AttributeType != AttributeTypeCode.String)
                {
                    Warn($"{ctx.Name}|{column.LogicalName}|search", $"{ctx.Name}.{column.LogicalName}: no es de tipo String; se omite de la búsqueda rápida");
                    continue;
                }

                search.Add(new XElement("condition", new XAttribute("attribute", column.LogicalName), new XAttribute("operator", "like"),
                    new XAttribute("value", "{0}")));
            }

            if (search.HasElements) entity.Add(search);
        }

        return new XElement("fetch", new XAttribute("version", "1.0"), new XAttribute("output-format", "xml-platform"),
            new XAttribute("mapping", "logical"), new XAttribute("distinct", "false"), new XAttribute("savedqueryid", viewId.ToString("D")),
            entity).ToString(SaveOptions.DisableFormatting);
    }

    private static string BuildLayout(TableContext ctx, List<AttributeMetadata> columns)
    {
        XElement row = new("row", new XAttribute("name", "result"), new XAttribute("id", ctx.PrimaryId));
        foreach (AttributeMetadata column in columns)
        {
            row.Add(new XElement("cell", new XAttribute("name", column.LogicalName), new XAttribute("width", Width(column.AttributeType))));
        }

        return new XElement("grid", new XAttribute("name", "resultset"), new XAttribute("object", ctx.ObjectTypeCode),
            new XAttribute("jump", ctx.PrimaryName), new XAttribute("select", "1"), new XAttribute("icon", "1"), new XAttribute("preview", "1"),
            row).ToString(SaveOptions.DisableFormatting);
    }

    private static int Width(AttributeTypeCode? type) => type switch
    {
        AttributeTypeCode.Money or AttributeTypeCode.Decimal or AttributeTypeCode.Double => 110,
        AttributeTypeCode.String => 200,
        AttributeTypeCode.Lookup or AttributeTypeCode.Owner or AttributeTypeCode.Customer => 160,
        _ => 100
    };

    // ---------- Formulario principal ----------

    private void ProcessForm(TableContext ctx)
    {
        const string kind = "formulario";
        try
        {
            Entity? form = FindForm(ctx.Name);
            if (form == null)
            {
                Error($"{ctx.Name} {kind}: no existe el formulario principal");
                return;
            }

            if (form.GetAttributeValue<bool?>("ismanaged") == true)
            {
                Error($"{ctx.Name} {kind}: el formulario es administrado; no se modifica");
                return;
            }

            string current = form.GetAttributeValue<string>("formxml") ?? string.Empty;
            string updated = BuildForm(ctx, current);
            XElement storedParts = FormParts(current);
            XElement proposedParts = FormParts(updated);
            bool changed = !XNode.DeepEquals(storedParts, proposedParts);
            if (changed)
            {
                Directory.CreateDirectory(BackupFolder);
                File.WriteAllText(Path.Combine(BackupFolder, $"{ctx.Name}.form.stored.xml"), storedParts.ToString(), Encoding.UTF8);
                File.WriteAllText(Path.Combine(BackupFolder, $"{ctx.Name}.form.proposed.xml"), proposedParts.ToString(), Encoding.UTF8);

                XElement backup = new("systemform", new XAttribute("name", form.GetAttributeValue<string>("name") ?? string.Empty),
                    new XElement("formxml", ToContent(current)));
                Backup(ctx.Name, "form", form.Id, backup);
            }

            Entity update = new("systemform", form.Id);
            update["formxml"] = updated;
            Finish(ctx.Name, kind, form.Id, SystemFormComponent, changed, update);
        }
        catch (Exception ex)
        {
            Error($"{ctx.Name} {kind}: {Flatten(ex)}");
        }
    }

    private Entity? FindForm(string table)
    {
        QueryExpression query = new("systemform") { ColumnSet = new ColumnSet("formid", "name", "formxml", "ismanaged") };
        query.Criteria.AddCondition("objecttypecode", ConditionOperator.Equal, table);
        query.Criteria.AddCondition("type", ConditionOperator.Equal, 2);
        query.AddOrder("name", OrderType.Ascending);
        query.AddOrder("formid", OrderType.Ascending);
        List<Entity> forms = _service.RetrieveMultiple(query).Entities.ToList();
        return forms.FirstOrDefault(f => f.GetAttributeValue<string>("name") == MainFormName) ?? forms.FirstOrDefault();
    }

    /// <summary>Replaces only tabs and header of the existing form XML; any other element (libraries, events...) is kept.</summary>
    private string BuildForm(TableContext ctx, string current)
    {
        XElement tabs = new("tabs");
        foreach (UiTab tab in ctx.Def.Tabs)
        {
            XElement? built = BuildTab(ctx, tab);
            if (built != null) tabs.Add(built);
        }

        XElement? header = BuildHeader(ctx);
        XElement? existing = TryParse(current);
        XElement form = existing is { Name.LocalName: "form" } ? new XElement(existing) : new XElement("form");

        XElement? oldTabs = form.Element("tabs");
        if (oldTabs != null) oldTabs.ReplaceWith(tabs);
        else form.AddFirst(tabs);

        XElement? oldHeader = form.Element("header");
        if (header != null)
        {
            if (oldHeader != null) oldHeader.ReplaceWith(header);
            else tabs.AddAfterSelf(header);
        }
        else
        {
            oldHeader?.Remove();
        }

        return form.ToString(SaveOptions.DisableFormatting);
    }

    private XElement? BuildHeader(TableContext ctx)
    {
        List<XElement> cells = FieldCells(ctx, ctx.Def.HeaderFields, "header");
        if (cells.Count == 0) return null;

        return new XElement("header", new XAttribute("id", StableId(ctx.Name, "header")), new XAttribute("celllabelposition", "Top"),
            new XAttribute("columns", new string('1', Math.Min(cells.Count, 4))), new XAttribute("labelwidth", "115"),
            new XAttribute("celllabelalignment", "Left"), new XElement("rows", new XElement("row", cells)));
    }

    private XElement? BuildTab(TableContext ctx, UiTab tab)
    {
        XElement sections = new("sections");
        foreach (UiSection section in tab.Sections)
        {
            XElement? built = BuildSection(ctx, tab, section);
            if (built != null) sections.Add(built);
        }

        if (!sections.HasElements) return null;

        string name = $"tab_{Slug(tab.Name)}";
        return new XElement("tab", new XAttribute("name", name), new XAttribute("id", StableId(ctx.Name, name)),
            new XAttribute("verticallayout", "true"), new XAttribute("expanded", "true"), new XAttribute("showlabel", "true"),
            new XAttribute("IsUserDefined", "0"), TextLabels(tab.Name),
            new XElement("columns", new XElement("column", new XAttribute("width", "100%"), sections)));
    }

    private XElement? BuildSection(TableContext ctx, UiTab tab, UiSection section)
    {
        string name = $"section_{Slug(tab.Name)}_{Slug(section.Name)}";
        List<XElement> rows = section.SubgridTable != null ? SubgridRows(ctx, section, name) : FieldRows(ctx, section, name);
        if (rows.Count == 0) return null;

        return new XElement("section", new XAttribute("name", name), new XAttribute("id", StableId(ctx.Name, name)),
            new XAttribute("showlabel", "true"), new XAttribute("showbar", "false"), new XAttribute("IsUserDefined", "0"),
            new XAttribute("columns", new string('1', section.Columns)), new XAttribute("labelwidth", "115"),
            new XAttribute("celllabelalignment", "Left"), new XAttribute("celllabelposition", "Left"), TextLabels(section.Name),
            new XElement("rows", rows));
    }

    private List<XElement> FieldRows(TableContext ctx, UiSection section, string sectionName)
    {
        List<XElement> cells = FieldCells(ctx, section.Fields, sectionName);
        List<XElement> rows = new();
        for (int i = 0; i < cells.Count; i += section.Columns)
        {
            rows.Add(new XElement("row", cells.Skip(i).Take(section.Columns)));
        }

        return rows;
    }

    private List<XElement> FieldCells(TableContext ctx, string[] fields, string scope)
    {
        List<XElement> cells = new();
        foreach (AttributeMetadata attribute in ctx.Existing(fields, this))
        {
            string classId = ClassIdFor(attribute.AttributeType);
            if (classId.Length == 0)
            {
                Warn($"{ctx.Name}|{attribute.LogicalName}|form",
                    $"{ctx.Name}.{attribute.LogicalName}: tipo {attribute.AttributeType} sin control definido; se omite del formulario");
                continue;
            }

            string name = attribute.LogicalName;
            cells.Add(new XElement("cell", new XAttribute("id", StableId(ctx.Name, $"{scope}/cell_{name}")), new XAttribute("showlabel", "true"),
                TextLabels(ctx.Label(attribute)),
                new XElement("control", new XAttribute("id", name), new XAttribute("classid", classId), new XAttribute("datafieldname", name),
                    new XAttribute("disabled", ctx.Def.ReadOnlyFields?.Contains(name) == true ? "true" : "false"))));
        }

        return cells;
    }

    private List<XElement> SubgridRows(TableContext ctx, UiSection section, string sectionName)
    {
        string target = section.SubgridTable!;
        string lookup = section.SubgridLookup!;
        if (!_defaultViewIds.TryGetValue(target, out Guid viewId))
        {
            throw new InvalidOperationException($"no se conoce la vista pública por defecto de {target} (¿falló su procesado?)");
        }

        OneToManyRelationshipMetadata? relationship = ctx.Meta.OneToManyRelationships
            .FirstOrDefault(r => r.ReferencingEntity == target && r.ReferencingAttribute == lookup);
        if (relationship == null) throw new InvalidOperationException($"no existe la relación 1:N de {target} por {lookup}");

        string view = viewId.ToString("B").ToUpperInvariant();
        XElement parameters = new("parameters",
            new XElement("ViewId", view),
            new XElement("IsUserView", "false"),
            new XElement("RelationshipName", relationship.SchemaName),
            new XElement("TargetEntityType", target),
            new XElement("AutoExpand", "Fixed"),
            new XElement("EnableQuickFind", "true"),
            new XElement("EnableViewPicker", "false"),
            new XElement("ViewIds", view),
            new XElement("EnableJumpBar", "false"),
            new XElement("RecordsPerPage", "25"));
        string controlId = $"subgrid_{Slug(target)}";
        XElement cell = new("cell", new XAttribute("id", StableId(ctx.Name, $"{sectionName}/cell_{controlId}")), new XAttribute("showlabel", "false"),
            new XAttribute("rowspan", "10"), new XAttribute("colspan", "1"), TextLabels(section.Name),
            new XElement("control", new XAttribute("id", controlId), new XAttribute("classid", SubgridClassId), parameters));
        return new List<XElement> { new("row", cell) };
    }

    private static XElement TextLabels(string text) =>
        new("labels", new XElement("label", new XAttribute("description", text), new XAttribute("languagecode", English)));

    private static string Slug(string text) => Regex.Replace(text.ToLowerInvariant(), "[^a-z0-9]+", "_").Trim('_');

    // ---------- Resultado, copia de seguridad y solución ----------

    private void Finish(string table, string kind, Guid id, int componentType, bool changed, Entity update, Entity? fallback = null)
    {
        bool missingFromSolution = !InSolution(table, id, componentType);
        if (!changed && !missingFromSolution)
        {
            _unchanged++;
            Console.WriteLine($"SIN CAMBIOS: {table} {kind}");
            return;
        }

        if (_dryRun)
        {
            _planned++;
            Console.WriteLine($"DRY-RUN: se actualizaría {table} {kind}{(missingFromSolution ? " (se añadiría a la solución)" : string.Empty)}");
            return;
        }

        if (changed)
        {
            try
            {
                _service.Update(update);
            }
            catch (System.ServiceModel.FaultException<OrganizationServiceFault> fault)
            {
                OrganizationServiceFault detail = fault.Detail;
                Console.WriteLine($"ERROR-DETALLE: {table} {kind} ErrorCode=0x{detail.ErrorCode:X8}");
                Console.WriteLine($"ERROR-DETALLE: Message={detail.Message}");
                if (detail.TraceText != null) Console.WriteLine($"ERROR-DETALLE: TraceText={detail.TraceText}");
                if (detail.InnerFault != null) Console.WriteLine($"ERROR-DETALLE: InnerFault={detail.InnerFault.Message}");
                if (fallback != null) RetryLayoutOnly(fallback);
                throw;
            }
        }

        if (missingFromSolution)
        {
            _service.Execute(new AddSolutionComponentRequest
            {
                ComponentId = id,
                ComponentType = componentType,
                SolutionUniqueName = _solution,
                AddRequiredComponents = false
            });
        }

        _updated++;
        Console.WriteLine($"ACTUALIZADO: {table} {kind}{(missingFromSolution ? " (añadido a la solución)" : string.Empty)}");
    }

    private void RetryLayoutOnly(Entity fallback)
    {
        try
        {
            _service.Update(fallback);
            Console.WriteLine("ERROR-DETALLE: reintento solo layoutxml: OK");
        }
        catch (Exception ex)
        {
            Console.WriteLine($"ERROR-DETALLE: reintento solo layoutxml: {Flatten(ex)}");
        }
    }

    private bool InSolution(string table, Guid id, int componentType)
    {
        if (HasSolutionRow(id, componentType, false)) return true;

        if (!_entityIds.TryGetValue(table, out Guid entityId))
        {
            RetrieveEntityResponse response = (RetrieveEntityResponse)_service.Execute(new RetrieveEntityRequest
            {
                LogicalName = table,
                EntityFilters = EntityFilters.Entity,
                RetrieveAsIfPublished = true
            });
            entityId = response.EntityMetadata.MetadataId ?? Guid.Empty;
            _entityIds[table] = entityId;
        }

        return entityId != Guid.Empty && HasSolutionRow(entityId, EntityComponent, true);
    }

    private bool HasSolutionRow(Guid objectId, int componentType, bool wholeEntity)
    {
        QueryExpression query = new("solutioncomponent") { ColumnSet = new ColumnSet("solutioncomponentid"), TopCount = 1 };
        query.Criteria.AddCondition("objectid", ConditionOperator.Equal, objectId);
        query.Criteria.AddCondition("componenttype", ConditionOperator.Equal, componentType);
        query.Criteria.AddCondition("solutionid", ConditionOperator.Equal, _solutionId);
        if (wholeEntity) query.Criteria.AddCondition("rootcomponentbehavior", ConditionOperator.Equal, 0);
        return _service.RetrieveMultiple(query).Entities.Count > 0;
    }

    private void Backup(string table, string kind, Guid id, XElement content)
    {
        Directory.CreateDirectory(BackupFolder);
        string path = Path.Combine(BackupFolder, $"{table}-{kind}-{id:D}-{_timestamp}.xml");
        content.Save(path);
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
            string entities = string.Concat(UiDefinitions.All.Select(t => $"<entity>{t.Name}</entity>"));
            _service.Execute(new PublishXmlRequest { ParameterXml = $"<importexportxml><entities>{entities}</entities></importexportxml>" });
            Console.WriteLine("PUBLICADO");
        }
        catch (Exception ex)
        {
            Error($"publicación: {Flatten(ex)}");
        }
    }

    // ---------- Utilidades ----------

    private void Error(string message)
    {
        _errors++;
        Console.WriteLine($"ERROR: {message}");
    }

    private void Warn(string key, string message)
    {
        if (!_warned.Add(key)) return;

        _warnings++;
        Console.WriteLine($"AVISO: {message}");
    }

    private static string Flatten(Exception ex) => ex.Message.ReplaceLineEndings(" ");

    /// <summary>Parsed XML as content for the backup file; if it is not valid XML, the raw text.</summary>
    private static object ToContent(string xml)
    {
        XElement? parsed = TryParse(xml);
        return parsed != null ? parsed : xml;
    }

    private static XElement? TryParse(string xml)
    {
        if (string.IsNullOrWhiteSpace(xml)) return null;

        try
        {
            return XElement.Parse(xml);
        }
        catch (System.Xml.XmlException)
        {
            return null;
        }
    }

    /// <summary>Compares two XML texts ignoring attribute order, GUID case and the savedqueryid attribute of the root.</summary>
    private static bool SameXml(string stored, string proposed)
    {
        XElement? a = TryParse(stored);
        XElement? b = TryParse(proposed);
        if (a == null || b == null) return string.Equals(stored.Trim(), proposed.Trim(), StringComparison.Ordinal);

        XElement left = Canonical(a);
        XElement right = Canonical(b);
        left.Attribute("savedqueryid")?.Remove();
        right.Attribute("savedqueryid")?.Remove();
        return XNode.DeepEquals(left, right);
    }

    /// <summary>Canonical tabs and header of a form XML (the only parts this tool replaces).</summary>
    private static XElement FormParts(string formXml)
    {
        XElement? root = TryParse(formXml);
        XElement parts = new("parts");
        foreach (string name in new[] { "tabs", "header" })
        {
            XElement? element = root?.Element(name);
            if (element != null) parts.Add(Canonical(element));
        }

        return parts;
    }

    private static string Lower(string value) => GuidPattern.Replace(value, m => m.Value.ToLowerInvariant());

    private static XElement Canonical(XElement source)
    {
        XElement copy = new(source.Name);
        foreach (XAttribute attribute in source.Attributes().OrderBy(a => a.Name.ToString(), StringComparer.Ordinal))
        {
            copy.Add(new XAttribute(attribute.Name, Lower(attribute.Value)));
        }

        foreach (XNode node in source.Nodes())
        {
            if (node is XElement element) copy.Add(Canonical(element));
            else if (node is XText text && !(source.HasElements && string.IsNullOrWhiteSpace(text.Value))) copy.Add(new XText(Lower(text.Value)));
        }

        return copy;
    }

    /// <summary>Deterministic GUID from table + element name, so a rerun produces identical XML.</summary>
    private static string StableId(string table, string element)
    {
        byte[] hash = MD5.HashData(Encoding.UTF8.GetBytes($"{table}|{element}"));
        return new Guid(hash).ToString("B").ToUpperInvariant();
    }

    private static string ClassIdFor(AttributeTypeCode? type) => type switch
    {
        AttributeTypeCode.String or AttributeTypeCode.Memo => "{4273EDBD-AC1D-40d3-9FB2-095C621B552D}",
        AttributeTypeCode.Lookup or AttributeTypeCode.Owner or AttributeTypeCode.Customer => "{270BD3DB-D9AF-4782-9025-509E298DEC0A}",
        AttributeTypeCode.Money => "{533B9E00-756B-4312-95A0-DC888637AC78}",
        AttributeTypeCode.Decimal or AttributeTypeCode.Double => "{C3EFE0C3-0EC6-42be-8349-CBD9079DFD8E}",
        AttributeTypeCode.Integer => "{C6D124CA-7EDA-4a60-AEA9-7FB8D318B68F}",
        AttributeTypeCode.DateTime => "{5B773807-9FB2-42db-97C3-7A91EFF8ADFF}",
        AttributeTypeCode.Picklist or AttributeTypeCode.State or AttributeTypeCode.Status => "{3EF39988-22BB-4f0b-BBBE-64B5A3748AEE}",
        AttributeTypeCode.Boolean => "{67FAC785-CD58-4f9f-ABB3-4B7DDC6ED5ED}",
        _ => string.Empty
    };

    private sealed class TableContext
    {
        private readonly Dictionary<string, AttributeMetadata> _attributes;

        public TableContext(UiTable def, EntityMetadata meta)
        {
            Def = def;
            Meta = meta;
            Name = def.Name;
            PrimaryName = meta.PrimaryNameAttribute;
            PrimaryId = meta.PrimaryIdAttribute;
            ObjectTypeCode = meta.ObjectTypeCode ?? 0;
            _attributes = meta.Attributes.ToDictionary(a => a.LogicalName, a => a, StringComparer.Ordinal);
        }

        public UiTable Def { get; }
        public EntityMetadata Meta { get; }
        public string Name { get; }
        public string PrimaryName { get; }
        public string PrimaryId { get; }
        public int ObjectTypeCode { get; }

        /// <summary>Existing columns in the order requested; a missing one is reported once (AVISO) and omitted.</summary>
        public List<AttributeMetadata> Existing(IEnumerable<string> names, UiSetup owner)
        {
            List<AttributeMetadata> result = new();
            foreach (string name in names)
            {
                if (_attributes.TryGetValue(name, out AttributeMetadata? attribute)) result.Add(attribute);
                else owner.Warn($"{Name}|{name}|missing", $"{Name}.{name}: la columna no existe; se omite");
            }

            return result;
        }

        public string Label(AttributeMetadata attribute)
        {
            Label? label = attribute.DisplayName;
            string? text = label?.LocalizedLabels.FirstOrDefault(l => l.LanguageCode == English)?.Label ?? label?.UserLocalizedLabel?.Label;
            return string.IsNullOrEmpty(text) ? attribute.LogicalName : text;
        }
    }
}
