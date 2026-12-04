# ProgressBarsIndicators - PCF Control

**Namespace:** Axazure  
**Control:** ProgressBarsIndicators  
**Display Name:** "Indicadores - Barras de progreso"  
**Type:** Field (Virtual Control) - React with Fluent UI v9

## Overview

ProgressBarsIndicators is a Power Apps Component Framework (PCF) control that displays up to 5 horizontal progress bars with color-coded thresholds based on numeric data. Each bar can display a custom label and has configurable amber/red thresholds for status indication.

## Features

- **5 Independent Progress Bars**: Display up to 5 numeric values simultaneously
- **Custom Labels**: Override field display names with custom labels for each bar
- **Responsive Width**: Bars scale to 100% container width with `trackContainerResize(true)`
- **Color-Coded Thresholds**:
  - Green (#3DB36B): Values < Amber Threshold (default: 70)
  - Amber (#F2B134): Values between Amber and Red Thresholds
  - Red (#E05A47): Values > Red Threshold (default: 100)
  - Gray (#9AA3AF): Null/empty values display "Sin datos"
- **Smart Display**: Values are shown with 2 decimals and % symbol (e.g., "34.29%")
- **Field Mapping**: Only displays bars for configured fields with associated column attributes
- **Field Security**: Respects column security (masks unreadable columns, disables in read-only mode)
- **Fluent UI v9 Design**: Modern styling with Fluent design language tokens

## Properties

### Bound Properties (Data)
- **host** (SingleLine.Text, required=true): Anchor field for form binding; value is never read/written
- **campo1–campo5** (Decimal/FP/Whole.None/Currency, usage=bound, required=false): Numeric data for bars 1–5
- **etiqueta1–etiqueta5** (SingleLine.Text, usage=input, required=false): Custom labels overriding field DisplayName

### Input Properties (Configuration)
- **umbralAmbar** (Whole.None, usage=input, default=70): Threshold for amber color
- **umbralRojo** (Whole.None, usage=input, default=100): Threshold for red color

## Installation & Build

### Prerequisites
- Node.js 14+ and npm
- Microsoft Power Apps CLI (`pac`)
- .NET Framework 4.6+ (for `pac pcf push`)

### Build Steps

1. **Install Dependencies**:
   ```bash
   cd PCF/ProgressBarsIndicators
   npm install
   ```

2. **Build the Control**:
   ```bash
   npm run build
   ```
   
   Or for production mode:
   ```bash
   npm run build -- --buildMode production
   ```

3. **Local Development (Optional)**:
   Start the dev server for real-time testing:
   ```bash
   npm start
   ```
   
   Or with backend proxy:
   ```bash
   npm run start:backend
   npm start
   ```

4. **Lint & Validation**:
   ```bash
   npm run lint
   ```

## Deployment to Dataverse

### Push to Dataverse Environment

1. **Install PAC CLI** (if not already installed):
   ```bash
   dotnet tool install -g Microsoft.PowerApps.CLI
   ```

2. **Authenticate to Dataverse**:
   ```bash
   pac auth create --url https://<environment>.crm.dynamics.com
   ```

3. **Push the Control**:
   ```bash
   cd PCF/ProgressBarsIndicators
   pac pcf push --publisher-prefix axz
   ```
   
   > **Note**: The publisher prefix `axz` follows Axazure conventions. Update if your environment uses a different prefix.

4. **Monitor Push Progress**:
   The command will display the plugin registration URL in Dataverse. Wait for deployment to complete.

### Create/Update Solution

1. **Initialize Solution** (if new):
   ```bash
   cd Solution
   pac solution init --publisher-name "Axazure" --publisher-prefix axz
   ```

2. **Add PCF Reference**:
   ```bash
   pac solution add-reference --path ../PCF/ProgressBarsIndicators
   ```

3. **Build Solution**:
   ```bash
   dotnet build --configuration Release
   ```

4. **Export Managed Solution**:
   ```bash
   pac solution export --path ./bin/Release/solution.zip --managed
   ```

## Form Configuration

### Add Control to Table

1. Open the **Power Apps Model-Driven App Designer**
2. Navigate to your table's form
3. Add or select a column for the **host** field (anchor point)
4. In the **Properties** pane, go to **Components** tab
5. Click **+ Add component**
6. Select **ProgressBarsIndicators**

### Configure Properties

1. **Data Binding**:
   - Map `campo1` to your first numeric column
   - Map `campo2–campo5` to additional numeric columns (leave blank to skip)
   - Set `host` to an auxiliary column (never modified by the control)

2. **Custom Labels** (optional):
   - Set `etiqueta1–etiqueta5` to custom label text
   - If empty, the control uses the column's DisplayName

3. **Thresholds** (optional):
   - Set `umbralAmbar` (default 70)
   - Set `umbralRojo` (default 100)
   - Adjust colors based on your business logic

### Example Configuration

| Property       | Value                        |
|---|---|
| `host`         | `msdyn_progressbars`         |
| `campo1`       | `msdyn_completionpct`        |
| `etiqueta1`    | `Completion %`               |
| `campo2`       | `msdyn_reviewpct`            |
| `etiqueta2`    | `Review %`                   |
| `umbralAmbar`  | `75`                         |
| `umbralRojo`   | `90`                         |

## Behavior & Edge Cases

### Display Logic
- **Null Values**: Show "Sin datos" in gray (#9AA3AF)
- **Values > 100%**: Bar fills to 100%, but percentage displays actual value (e.g., bar shows full but text shows "125.00%")
- **Missing Columns**: Bars are skipped if `attributes` are undefined
- **Field Security**: Masked columns show "Sin datos"; control disables in read-only mode

### Refresh Behavior
- **Automatic**: Updates on `updateView()` when any form field changes
- **No Web API Calls**: All data comes from form context (performance optimized)
- **Responsive**: Respects container resize via `trackContainerResize(true)`

## Troubleshooting

### Control Not Appearing
- Verify `host` field exists and is mapped
- Check browser console for TypeScript/React errors
- Ensure column security allows at least "Read" access

### Incorrect Colors
- Verify `umbralAmbar` < `umbralRojo` in configuration
- Check that numeric values are properly formatted (decimals/percentages)
- Ensure no formula fields are returning unexpected types

### Performance Issues
- Avoid binding 100+ rows in a single subgrid; use filtering
- Reduce update frequency if `updateView()` is called too often
- Disable container resize tracking if not needed: remove `context.mode.trackContainerResize(true)`

## Code Structure

```
PCF/ProgressBarsIndicators/
├── index.ts                           # Main ReactControl interface
├── components/
│   ├── ProgressBarsControl.tsx        # Root React component
│   └── ProgressBar.tsx                # Individual bar component
├── services/
│   └── (placeholder for future utilities)
├── strings/
│   └── ProgressBarsIndicators.1033.resx  # English localization
├── generated/
│   ├── ManifestTypes.ts               # Auto-generated manifest types
│   └── (TypeScript generated files)
├── ControlManifest.Input.xml          # PCF manifest (source)
├── ControlManifest.xml                # Generated manifest
├── tsconfig.json                      # TypeScript configuration
├── package.json                       # Dependencies & scripts
└── README.md                          # This file
```

## Technical Notes

### TypeScript & ESLint
- Strict `@typescript-eslint/no-unsafe-assignment` rules enforced
- ComponentFramework context types use `unknown`, requiring runtime type checks
- ESLint disable comments used only where necessary for type safety

### React & Fluent UI
- React version: 16.14.0 (pinned by pac CLI)
- @fluentui/react-components: 9.68.0
- Runtime React version in Dataverse: 17.0.2 (platform-provided)
- Fluent design tokens applied via `useTheme()` hook

### Browser Support
- Chrome 90+
- Edge 90+ (Chromium)
- Safari 14+
- Firefox 88+

## Support & Maintenance

### Reporting Issues
- Include browser console errors
- Provide sample data values and expected vs actual colors
- Specify Dataverse environment version

### Contributing
- Follow Axazure code conventions (file naming, namespacing, comments)
- Add unit tests for new features using existing test infrastructure
- Update README with new properties or configuration examples

## License

© 2026 Axazure. All rights reserved.

---

**Last Updated**: 2026-12-04  
**Control Version**: 1.0.0  
**Manifest Version**: 1.0.0
