using System.Text.Json.Nodes;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Query;

namespace EvmSchemaSetup;

/// <summary>--flow: connection reference, and the definition (clientdata) of the "EVM - Cierre mensual" flow created beforehand in the portal.</summary>
internal sealed class FlowSetup
{
    private const int ModernFlowCategory = 5;
    private const int DraftState = 0;
    private const string FlowName = "EVM - Cierre mensual";
    private const string FlowFile = "evm-cierre-mensual.json";
    private const string ConnectionReferenceName = "axz_evmdataverse";
    private const string ConnectionReferenceDisplayName = "AXAZURE - EVM Dataverse";
    private const string ConnectorId = "/providers/Microsoft.PowerApps/apis/shared_commondataserviceforapps";

    private readonly IOrganizationService _service;
    private readonly string _solution;
    private readonly bool _dryRun;
    private int _created;
    private int _updated;
    private int _unchanged;
    private int _planned;
    private int _errors;

    public FlowSetup(IOrganizationService service, string solution, bool dryRun)
    {
        _service = service;
        _solution = solution;
        _dryRun = dryRun;
    }

    public int Run()
    {
        string path = Path.Combine(System.AppContext.BaseDirectory, "Flows", FlowFile);
        if (!File.Exists(path))
        {
            Console.WriteLine($"ERROR: no existe la definición del flujo: {path}");
            return 1;
        }

        string clientData;
        try
        {
            clientData = JsonNode.Parse(File.ReadAllText(path))!.ToJsonString();
        }
        catch (Exception ex)
        {
            Console.WriteLine($"ERROR: el JSON del flujo no es válido: {Flatten(ex)}");
            return 1;
        }

        if (!SolutionExists())
        {
            Console.WriteLine($"ERROR: la solución '{_solution}' no existe.");
            return 1;
        }

        try
        {
            EnsureConnectionReference();
            EnsureFlow(clientData);
        }
        catch (Exception ex)
        {
            _errors++;
            Console.WriteLine($"ERROR: {Flatten(ex)}");
        }

        Console.WriteLine($"RESUMEN: creados={_created}, actualizados={_updated}, sin cambios={_unchanged}, dry-run={_planned}, errores={_errors}");
        return _errors > 0 ? 1 : 0;
    }

    private bool SolutionExists()
    {
        QueryExpression query = new("solution") { ColumnSet = new ColumnSet("solutionid"), TopCount = 1 };
        query.Criteria.AddCondition("uniquename", ConditionOperator.Equal, _solution);
        return _service.RetrieveMultiple(query).Entities.Any();
    }

    private void EnsureConnectionReference()
    {
        QueryExpression query = new("connectionreference") { ColumnSet = new ColumnSet("connectionreferenceid"), TopCount = 1 };
        query.Criteria.AddCondition("connectionreferencelogicalname", ConditionOperator.Equal, ConnectionReferenceName);
        if (_service.RetrieveMultiple(query).Entities.Count > 0)
        {
            _unchanged++;
            Console.WriteLine($"SIN CAMBIOS: connectionreference {ConnectionReferenceName}");
            return;
        }

        if (_dryRun)
        {
            _planned++;
            Console.WriteLine($"DRY-RUN: se crearía connectionreference {ConnectionReferenceName} (sin conexión asociada) en la solución");
            return;
        }

        Entity reference = new("connectionreference")
        {
            ["connectionreferencelogicalname"] = ConnectionReferenceName,
            ["connectionreferencedisplayname"] = ConnectionReferenceDisplayName,
            ["connectorid"] = ConnectorId
        };
        CreateRequest request = new() { Target = reference };
        request.Parameters["SolutionUniqueName"] = _solution;
        _service.Execute(request);
        _created++;
        Console.WriteLine($"CREADO: connectionreference {ConnectionReferenceName} (añadida a la solución)");
    }

    private void EnsureFlow(string clientData)
    {
        Entity? existing = FindFlow();
        if (existing == null)
        {
            _errors++;
            Console.WriteLine($"ERROR: no existe el flujo '{FlowName}'. Power Automate no admite crearlo por API. Créalo vacío en el portal:");
            Console.WriteLine($"  1. make.powerautomate.com > Soluciones > '{_solution}' > Nuevo > Automatización > Flujo de nube > Programado.");
            Console.WriteLine($"  2. Nombre exacto '{FlowName}'; añade una acción Dataverse 'Enumerar filas' con la referencia de conexión {ConnectionReferenceName}.");
            Console.WriteLine("  3. Guárdalo y vuelve a lanzar --flow.");
            return;
        }

        string? stored = existing.GetAttributeValue<string>("clientdata");
        if (SameJson(stored, clientData))
        {
            _unchanged++;
            Console.WriteLine($"SIN CAMBIOS: flujo '{FlowName}' ({existing.Id})");
            return;
        }

        int state = existing.GetAttributeValue<OptionSetValue>("statecode")?.Value ?? DraftState;
        if (_dryRun)
        {
            _planned++;
            string toggle = state == DraftState ? string.Empty : " (se desactivaría y se volvería a activar)";
            Console.WriteLine($"DRY-RUN: se actualizaría clientdata del flujo '{FlowName}' ({existing.Id}){toggle}");
            return;
        }

        if (state != DraftState) SetState(existing.Id, DraftState, 1);
        try
        {
            _service.Update(new Entity("workflow", existing.Id) { ["clientdata"] = clientData });
            _updated++;
            Console.WriteLine($"ACTUALIZADO: flujo '{FlowName}' ({existing.Id})");
        }
        catch (Exception ex)
        {
            _errors++;
            Console.WriteLine($"ERROR: el servicio de Flow rechazó la definición: {Flatten(ex)}");
        }
        finally
        {
            if (state != DraftState) SetState(existing.Id, state, 2);
        }
    }

    private void SetState(Guid workflowId, int state, int status)
    {
        try
        {
            _service.Execute(new SetStateRequest
            {
                EntityMoniker = new EntityReference("workflow", workflowId),
                State = new OptionSetValue(state),
                Status = new OptionSetValue(status)
            });
            Console.WriteLine($"ESTADO: flujo {(state == DraftState ? "desactivado" : "activado")}");
        }
        catch (Exception ex)
        {
            _errors++;
            Console.WriteLine($"ERROR: no se pudo cambiar el estado del flujo a {state}/{status}: {Flatten(ex)}");
        }
    }

    private Entity? FindFlow()
    {
        QueryExpression query = new("workflow") { ColumnSet = new ColumnSet("clientdata", "statecode"), TopCount = 1 };
        query.Criteria.AddCondition("name", ConditionOperator.Equal, FlowName);
        query.Criteria.AddCondition("category", ConditionOperator.Equal, ModernFlowCategory);
        return _service.RetrieveMultiple(query).Entities.FirstOrDefault();
    }

    private static bool SameJson(string? stored, string proposed)
    {
        if (string.IsNullOrWhiteSpace(stored)) return false;

        try
        {
            return JsonNode.DeepEquals(JsonNode.Parse(stored), JsonNode.Parse(proposed));
        }
        catch (Exception)
        {
            return false;
        }
    }

    private static string Flatten(Exception ex) => ex.Message.ReplaceLineEndings(" ");
}
