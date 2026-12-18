using ProjectOpsExcelImporter.Calendars;
using ProjectOpsExcelImporter.Proa;
using Xunit;

namespace ProjectOpsExcelImporter.Tests;

public class ProaUserMessagesTests
{
    [Fact]
    public void Truncate_deja_igual_lo_que_cabe_y_corta_con_puntos_suspensivos_lo_que_no()
    {
        Assert.Equal("abc", ProaUserMessages.Truncate("abc", 3));
        Assert.Equal("ab…", ProaUserMessages.Truncate("abcdef", 3));
        Assert.Equal(string.Empty, ProaUserMessages.Truncate(null));
        Assert.Equal(2000, ProaUserMessages.Truncate(new string('x', 5000)).Length);
    }

    [Fact]
    public void FromViolations_con_12_tareas_sobre_el_limite_de_vinculos_lista_10_y_termina_con_y_2_mas()
    {
        var violations = Enumerable.Range(1, 12)
            .Select(uid => new PlatformLimitViolation("LinksPerTask", uid, $"T{uid}", "25 links (predecessors + successors)", "20 links")).ToList();

        var message = Assert.Single(ProaUserMessages.FromViolations(violations));

        for (var uid = 1; uid <= 10; uid++) Assert.Contains($"{uid} \"T{uid}\"", message);
        Assert.DoesNotContain("11 \"T11\"", message);
        Assert.DoesNotContain("12 \"T12\"", message);
        Assert.Contains("12 tarea(s)", message);
        Assert.Contains(" y 2 más. No se ha creado nada en Project Operations.", message);
    }

    [Fact]
    public void Los_mensajes_para_el_usuario_nunca_mencionan_Dataverse()
    {
        Assert.DoesNotContain("Dataverse", ProaUserMessages.FromDataverseError(RealDupPred));
        Assert.DoesNotContain("Dataverse", ProaUserMessages.FromDataverseError("hola"));
        var cycle = new PlatformLimitViolation(ProaMapper.CycleRule, 0, string.Empty, "1 -> 2 -> 1", string.Empty);
        foreach (var message in ProaUserMessages.FromViolations([cycle])) Assert.DoesNotContain("Dataverse", message);
    }

    private static string LagWarning(decimal lag, string units)
    {
        var tasks = new[] { new MppTask { UniqueId = 1, Name = "A" }, new MppTask { UniqueId = 2, Name = "B" } };
        MppDependency Dep(int id, decimal l, string u) => new() { RelationUniqueId = id, PredecessorUniqueId = 1, SuccessorUniqueId = 2, RelationType = "FinishStart", LagValue = l, LagUnits = u };
        // El primero (retardo 0 minutos) se descarta frente al segundo, que tiene más retardo; el aviso nombra ambos.
        return Assert.Single(DependencyImportPlanner.SubstituteSummaryLinks(tasks, [Dep(1, 0m, "Minutes"), Dep(2, lag, units)]).Warnings);
    }

    [Theory]
    [InlineData(2, "Days", "se conserva FS con retardo 2 días y se descarta FS con retardo 0 minutos")]
    [InlineData(4, "Hours", "retardo 4 horas")]
    [InlineData(30, "Minutes", "retardo 30 minutos")]
    [InlineData(1, "Weeks", "retardo 1 semana")]
    [InlineData(3, "Weeks", "retardo 3 semanas")]
    [InlineData(1, "Months", "retardo 1 mes")]
    [InlineData(2, "Months", "retardo 2 meses")]
    [InlineData(1, "Days", "retardo 1 día")]
    public void El_aviso_de_par_duplicado_formatea_el_retardo_en_espanol(int lag, string units, string expected)
        => Assert.Contains(expected, LagWarning(lag, units));

    // Texto real registrado por el worker (prefijo del importador + cuerpo de la respuesta), E_DUPPRED en el lote 84.
    private const string RealDupPred = """
        Dataverse devolvió 400 Bad Request en POST https://projectoperationscore.crm4.dynamics.com/api/data/v9.2/msdyn_ExecuteOperationSetV1. Respuesta: {"error":{"code":"0x80040224","message":"{\"code\":\"-1946156987\",\"message\":\"{\\\"errorId\\\":-1945829329,\\\"errorKey\\\":\\\"E_BATCHFAILED\\\",\\\"ErrorMessage\\\":\\\"One of the batch requests failed\\\",\\\"failedBatchRequestIndex\\\":84,\\\"failedBatchRequestError\\\":{\\\"errorId\\\":-1946156987,\\\"errorKey\\\":\\\"E_DUPPRED\\\",\\\"ErrorMessage\\\":\\\"Duplicate predecessor\\\"}}\",\"innerError\":{\"code\":\"-1946156987\",\"message\":\"{\\\"errorId\\\":-1945829329,\\\"errorKey\\\":\\\"E_BATCHFAILED\\\",\\\"ErrorMessage\\\":\\\"One of the batch requests failed\\\",\\\"failedBatchRequestIndex\\\":84,\\\"failedBatchRequestError\\\":{\\\"errorId\\\":-1946156987,\\\"errorKey\\\":\\\"E_DUPPRED\\\",\\\"ErrorMessage\\\":\\\"Duplicate predecessor\\\"}}\",\"innerError\":null}}"}}
        """;

    private const string Hint = "Puede que el proyecto haya quedado creado a medias: bórralo antes de reintentar.";

    [Fact]
    public void FromDataverseError_E_DUPPRED_real_indica_vinculo_duplicado_y_lote_84()
        => Assert.Equal($"Project Operations rechazó un vínculo duplicado entre dos tareas (lote 84). {Hint}", ProaUserMessages.FromDataverseError(RealDupPred));

    // SINTÉTICO: no es una respuesta real; reutiliza la estructura del caso real cambiando errorKey, ErrorMessage y failedBatchRequestIndex.
    [Fact]
    public void FromDataverseError_E_LIMITEXCEEDED_LINKS_PER_TASK_sintetico_indica_el_limite_de_20_y_lote_3()
    {
        var synthetic = RealDupPred.Replace("E_DUPPRED", "E_LIMITEXCEEDED_LINKS_PER_TASK").Replace("Duplicate predecessor", "Link limit exceeded");
        synthetic = System.Text.RegularExpressions.Regex.Replace(synthetic, @"(failedBatchRequestIndex\W+)84", "${1}3");
        Assert.Contains("E_LIMITEXCEEDED_LINKS_PER_TASK", synthetic);
        Assert.Equal($"Una tarea supera los 20 vínculos permitidos por Project Operations (lote 3). {Hint}", ProaUserMessages.FromDataverseError(synthetic));
    }

    [Fact]
    public void FromDataverseError_con_otro_errorKey_usa_el_formato_generico_con_el_mas_interno()
    {
        var other = RealDupPred.Replace("E_DUPPRED", "E_SOMETHING_ELSE").Replace("Duplicate predecessor", "Something else happened");
        Assert.Equal($"Error de Project Operations: E_SOMETHING_ELSE - Something else happened (lote 84). {Hint}", ProaUserMessages.FromDataverseError(other));
    }

    [Fact]
    public void FromDataverseError_sin_failedBatchRequestIndex_omite_el_lote()
    {
        var message = ProaUserMessages.FromDataverseError("""{"error":{"message":"{\"errorKey\":\"E_DUPPRED\",\"ErrorMessage\":\"Duplicate predecessor\"}"}}""");
        Assert.Equal($"Project Operations rechazó un vínculo duplicado entre dos tareas. {Hint}", message);
        Assert.DoesNotContain("(lote", message);
    }

    [Fact]
    public void FromDataverseError_con_JSON_ilegible_usa_la_expresion_regular_y_con_texto_no_interpretable_no_lanza()
    {
        // JSON truncado (no se puede leer) pero con los campos entre barras invertidas.
        var truncated = RealDupPred[..RealDupPred.IndexOf("\"innerError", StringComparison.Ordinal)];
        Assert.Equal($"Project Operations rechazó un vínculo duplicado entre dos tareas (lote 84). {Hint}", ProaUserMessages.FromDataverseError(truncated));

        Assert.Equal("Error de Project Operations (ver log)", ProaUserMessages.FromDataverseError("hola"));
        Assert.Equal("Error de Project Operations (ver log)", ProaUserMessages.FromDataverseError(null));
        Assert.Equal("Error de Project Operations (ver log)", ProaUserMessages.FromDataverseError("{ no es json } errorId"));
    }
}
