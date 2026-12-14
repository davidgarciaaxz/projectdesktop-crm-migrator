using System.Text;
using Microsoft.PowerPlatform.Dataverse.Client;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace EvmSchemaSetup;

internal static class Program
{
    private static int Main(string[] args)
    {
        Console.OutputEncoding = Encoding.UTF8;

        string? solution = null;
        bool dryRun = false;
        bool fixLabels = false;
        bool ui = false;
        bool flow = false;
        for (int i = 0; i < args.Length; i++)
        {
            if (args[i] == "--solution" && i + 1 < args.Length) solution = args[++i];
            else if (args[i] == "--dry-run") dryRun = true;
            else if (args[i] == "--ui") ui = true;
            else if (args[i] == "--fix-labels") fixLabels = true;
            else if (args[i] == "--flow") flow = true;
        }

        if (string.IsNullOrWhiteSpace(solution))
        {
            Console.WriteLine("ERROR: falta el argumento obligatorio --solution <uniquename>.");
            return 1;
        }

        string? conn = Environment.GetEnvironmentVariable("DATAVERSE_CONN");
        if (string.IsNullOrWhiteSpace(conn))
        {
            Console.WriteLine("ERROR: falta la variable de entorno DATAVERSE_CONN.");
            return 1;
        }

        try
        {
            using ServiceClient client = new(conn);
            if (!client.IsReady)
            {
                Console.WriteLine($"ERROR: no se pudo conectar a Dataverse: {client.LastError}");
                return 1;
            }

            if (flow) return new FlowSetup(client, solution, dryRun).Run();
            if (ui) return new UiSetup(client, solution, dryRun).Run();

            Labels.Init(client);
            int optionPrefix = ReadPublisher(client, solution);
            SchemaSetup setup = new(client, solution, optionPrefix, dryRun, fixLabels);
            return setup.Run();
        }
        catch (Exception ex)
        {
            Console.WriteLine($"ERROR: {ex.Message}");
            return 1;
        }
    }

    private static int ReadPublisher(IOrganizationService service, string solution)
    {
        QueryExpression query = new("solution")
        {
            ColumnSet = new ColumnSet("uniquename", "publisherid"),
            TopCount = 1
        };
        query.Criteria.AddCondition("uniquename", ConditionOperator.Equal, solution);
        Entity? sol = service.RetrieveMultiple(query).Entities.FirstOrDefault();
        if (sol == null) throw new InvalidOperationException($"La solución '{solution}' no existe.");

        Guid publisherId = sol.GetAttributeValue<EntityReference>("publisherid").Id;
        Entity publisher = service.Retrieve("publisher", publisherId, new ColumnSet("customizationprefix", "customizationoptionvalueprefix"));
        string? prefix = publisher.GetAttributeValue<string>("customizationprefix");
        if (!string.Equals(prefix, "axz", StringComparison.Ordinal))
        {
            throw new InvalidOperationException($"El publisher de la solución tiene el prefijo '{prefix}', se esperaba 'axz'.");
        }

        int? optionPrefix = publisher.GetAttributeValue<int?>("customizationoptionvalueprefix");
        if (optionPrefix == null) throw new InvalidOperationException("El publisher no tiene customizationoptionvalueprefix.");
        return optionPrefix.Value;
    }
}
