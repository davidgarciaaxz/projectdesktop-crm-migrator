namespace ProjectOpsExcelImporter.Calendars;

/// <summary>
/// Reintento de un bloque completo (crear OperationSet, añadir operaciones, ejecutar y esperar) cuando el servicio de planificación lo rechaza
/// porque el proyecto está ocupado con otro recálculo (transitorio al importar varios proyectos en paralelo). Un OperationSet fallido no se puede
/// volver a ejecutar: cada intento vuelve a lanzar el bloque entero y por tanto crea un OperationSet nuevo.
/// </summary>
internal static class PssBusyRetry
{
    private static readonly TimeSpan[] Waits = [TimeSpan.FromSeconds(15), TimeSpan.FromSeconds(30), TimeSpan.FromSeconds(60)];

    public static bool IsProjectBusy(string? errorText)
        => errorText is not null
           && (errorText.Contains("waiting for another schedule operation", StringComparison.OrdinalIgnoreCase)
               || errorText.Contains("schedule save timeout", StringComparison.OrdinalIgnoreCase));

    /// <param name="action">Recibe el número de intento (1 = primero) y debe ejecutar el bloque completo.</param>
    /// <param name="output">Salida del log; si es null se usa DataverseClient.Trace.</param>
    /// <param name="delay">Espera inyectable; si es null, Task.Delay.</param>
    public static async Task<T> RunAsync<T>(Func<int, Task<T>> action, string label, TextWriter? output, Func<TimeSpan, CancellationToken, Task>? delay, CancellationToken ct)
    {
        for (var attempt = 1; ; attempt++)
        {
            try { return await action(attempt).ConfigureAwait(false); }
            catch (InvalidOperationException ex) when (IsProjectBusy(ex.Message) && attempt <= Waits.Length)
            {
                var wait = Waits[attempt - 1];
                (output ?? DataverseClient.Trace)?.WriteLine(
                    $"      Retry               : {label} attempt {attempt}/{Waits.Length} after {wait.TotalSeconds:0} s (PSS busy: another schedule operation running)");
                await (delay ?? Task.Delay)(wait, ct).ConfigureAwait(false);
            }
        }
    }

    public static Task RunAsync(Func<int, Task> action, string label, TextWriter? output, Func<TimeSpan, CancellationToken, Task>? delay, CancellationToken ct)
        => RunAsync<bool>(async attempt => { await action(attempt).ConfigureAwait(false); return true; }, label, output, delay, ct);
}
