using ProjectOpsExcelImporter.Calendars;
using Xunit;

namespace ProjectOpsExcelImporter.Tests;

public class WorkWeekFilterTests
{
    private readonly NormalizedWorkWeek _ww1 = new("WW1", new DateOnly(2025, 01, 01), new DateOnly(2025, 01, 31), []);
    private readonly NormalizedWorkWeek _ww2 = new("WW2", new DateOnly(2025, 02, 01), new DateOnly(2025, 02, 28), []);
    private readonly NormalizedWorkWeek _ww3 = new("WW3", new DateOnly(2025, 03, 01), new DateOnly(2025, 03, 31), []);
    private readonly NormalizedWorkWeek _ww4 = new("WW4", new DateOnly(2025, 04, 01), new DateOnly(2025, 04, 30), []);

    [Fact]
    public void Sin_fecha_de_inicio_proyecto_mantiene_todas_las_WorkWeeks()
    {
        var wws = new[] { _ww1, _ww2, _ww3, _ww4 };
        var warnings = new List<string>();

        var result = WorkWeekFilterService.Filter(wws, null, warnings);

        Assert.Equal(4, result.TotalCount);
        Assert.Equal(0, result.DiscardedCount);
        Assert.Equal(0, result.TrimmedCount);
        Assert.Equal(4, result.Filtered.Count);
        Assert.Empty(warnings);
    }

    [Fact]
    public void WorkWeek_completamente_anterior_al_inicio_se_descarta()
    {
        // WW1 (01/01-01/31) es completamente anterior a 02/15
        // WW2 (02/01-02/28) cruza 02/15
        // WW3 (03/01-03/31) está después de 02/15
        var wws = new[] { _ww1, _ww2, _ww3 };
        var projectStart = new DateOnly(2025, 02, 15);
        var warnings = new List<string>();

        var result = WorkWeekFilterService.Filter(wws, projectStart, warnings);

        Assert.Equal(3, result.TotalCount);
        Assert.Equal(1, result.DiscardedCount);  // WW1
        Assert.Equal(1, result.TrimmedCount);    // WW2 cruza
        Assert.Equal(2, result.Filtered.Count);  // WW2 (recortada) + WW3
        Assert.Equal(2, warnings.Count);         // Una por descarte, una por recorte
        Assert.Contains("WW1", warnings.First(w => w.Contains("descartada")));
        Assert.Contains("recortada", warnings.First(w => w.Contains("recortada")));
    }

    [Fact]
    public void WorkWeek_que_cruza_el_inicio_se_recorta()
    {
        // WW2 (02/01-02/28) cruza 02/15
        var wws = new[] { _ww2 };
        var projectStart = new DateOnly(2025, 02, 15);
        var warnings = new List<string>();

        var result = WorkWeekFilterService.Filter(wws, projectStart, warnings);

        Assert.Equal(1, result.TotalCount);
        Assert.Equal(0, result.DiscardedCount);
        Assert.Equal(1, result.TrimmedCount);
        Assert.Single(result.Filtered);
        var trimmed = result.Filtered[0];
        Assert.Equal(new DateOnly(2025, 02, 15), trimmed.From);  // Inicio recortado
        Assert.Equal(new DateOnly(2025, 02, 28), trimmed.To);    // Fin igual
        Assert.Single(warnings);
        Assert.Contains("recortada", warnings[0]);
    }

    [Fact]
    public void WorkWeek_que_empieza_en_o_despues_del_inicio_se_mantiene()
    {
        // WW3 (03/01-03/31) comienza en o después de 02/15
        var wws = new[] { new NormalizedWorkWeek("WW", new DateOnly(2025, 02, 15), new DateOnly(2025, 02, 28), []) };
        var projectStart = new DateOnly(2025, 02, 15);
        var warnings = new List<string>();

        var result = WorkWeekFilterService.Filter(wws, projectStart, warnings);

        Assert.Equal(1, result.TotalCount);
        Assert.Equal(0, result.DiscardedCount);  
        Assert.Equal(0, result.TrimmedCount);    
        Assert.Single(result.Filtered);
        Assert.Empty(warnings);
    }

    [Fact]
    public void WorkWeek_que_empieza_exactamente_en_el_inicio_se_mantiene()
    {
        // WW2 (02/15-02/28) comienza exactamente en 02/15
        var wws = new[] { new NormalizedWorkWeek("WW", new DateOnly(2025, 02, 15), new DateOnly(2025, 02, 28), []) };
        var projectStart = new DateOnly(2025, 02, 15);
        var warnings = new List<string>();

        var result = WorkWeekFilterService.Filter(wws, projectStart, warnings);

        Assert.Equal(1, result.TotalCount);
        Assert.Equal(0, result.DiscardedCount);
        Assert.Equal(0, result.TrimmedCount);
        Assert.Single(result.Filtered);
        Assert.Empty(warnings);
    }

    [Fact]
    public void Todas_las_WorkWeeks_descartadas_resulta_en_lista_vacia()
    {
        var wws = new[] { _ww1, _ww2, _ww3 };
        var projectStart = new DateOnly(2025, 04, 01);  // Después de todas
        var warnings = new List<string>();

        var result = WorkWeekFilterService.Filter(wws, projectStart, warnings);

        Assert.Equal(3, result.TotalCount);
        Assert.Equal(3, result.DiscardedCount);
        Assert.Equal(0, result.TrimmedCount);
        Assert.Empty(result.Filtered);
        Assert.Equal(3, warnings.Count);
    }

    [Fact]
    public void Mezcla_de_descartadas_recortadas_y_mantenidas()
    {
        // WW1 (01/01-01/31): descartada
        // WW2 (02/01-02/28): recortada a 02/15-02/28
        // WW3 (03/01-03/31): mantenida
        var wws = new[] { _ww1, _ww2, _ww3 };
        var projectStart = new DateOnly(2025, 02, 15);
        var warnings = new List<string>();

        var result = WorkWeekFilterService.Filter(wws, projectStart, warnings);

        Assert.Equal(3, result.TotalCount);
        Assert.Equal(1, result.DiscardedCount);
        Assert.Equal(1, result.TrimmedCount);
        Assert.Equal(2, result.Filtered.Count);

        // Verificar WW2 recortada
        var ww2Trimmed = result.Filtered.First(w => w.Name == "WW2");
        Assert.Equal(new DateOnly(2025, 02, 15), ww2Trimmed.From);
        Assert.Equal(new DateOnly(2025, 02, 28), ww2Trimmed.To);

        // Verificar WW3 sin cambios
        var ww3Kept = result.Filtered.First(w => w.Name == "WW3");
        Assert.Equal(new DateOnly(2025, 03, 01), ww3Kept.From);
        Assert.Equal(new DateOnly(2025, 03, 31), ww3Kept.To);

        Assert.Equal(2, warnings.Count);
    }

    [Fact]
    public void Proyecto_que_empieza_en_año_siguiente()
    {
        // WorkWeek de 2025, proyecto empieza en 2026
        var wws = new[] { _ww1, _ww2, _ww3, _ww4 };
        var projectStart = new DateOnly(2026, 01, 01);
        var warnings = new List<string>();

        var result = WorkWeekFilterService.Filter(wws, projectStart, warnings);

        Assert.Equal(4, result.TotalCount);
        Assert.Equal(4, result.DiscardedCount);
        Assert.Empty(result.Filtered);
    }

    [Fact]
    public void WorkWeek_que_termina_exactamente_el_dia_antes_del_inicio_se_descarta()
    {
        // WW termina 02/14, proyecto empieza 02/15
        var wws = new[] { new NormalizedWorkWeek("WW", new DateOnly(2025, 02, 01), new DateOnly(2025, 02, 14), []) };
        var projectStart = new DateOnly(2025, 02, 15);
        var warnings = new List<string>();

        var result = WorkWeekFilterService.Filter(wws, projectStart, warnings);

        Assert.Equal(1, result.TotalCount);
        Assert.Equal(1, result.DiscardedCount);
        Assert.Empty(result.Filtered);
    }

    [Fact]
    public void WorkWeek_que_termina_el_mismo_dia_del_inicio_se_recorta()
    {
        // WW termina 02/15, proyecto empieza 02/15
        var wws = new[] { new NormalizedWorkWeek("WW", new DateOnly(2025, 02, 01), new DateOnly(2025, 02, 15), []) };
        var projectStart = new DateOnly(2025, 02, 15);
        var warnings = new List<string>();

        var result = WorkWeekFilterService.Filter(wws, projectStart, warnings);

        Assert.Equal(1, result.TotalCount);
        Assert.Equal(0, result.DiscardedCount);
        Assert.Equal(1, result.TrimmedCount);
        Assert.Single(result.Filtered);
        var trimmed = result.Filtered[0];
        Assert.Equal(new DateOnly(2025, 02, 15), trimmed.From);
        Assert.Equal(new DateOnly(2025, 02, 15), trimmed.To);
    }
}
