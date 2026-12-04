# ProgressBarsIndicators - Solution Deployment Guide

This document provides step-by-step instructions for packaging and deploying the ProgressBarsIndicators PCF control in a Dataverse solution.

## Prerequisites

- Microsoft Power Apps CLI (`pac`) installed
- .NET 6.0+ SDK
- Dataverse environment with admin or developer access
- Control already built: `PCF\ProgressBarsIndicators\out\controls\ProgressBarsIndicators\`

## Solution Creation & Packaging

### Step 1: Initialize Solution

Create a new Dataverse solution to contain the control.

```bash
# Navigate to solution folder (create if needed)
mkdir Solution
cd Solution

# Initialize solution with Axazure publisher settings
pac solution init --publisher-name "Axazure" --publisher-prefix axz --version 1.0.0.0
```

This generates:
- `Other\Solution.xml` (solution manifest)
- `other\Customizations.xml` (component definitions)
- `Solution.sln` (Visual Studio solution file)

### Step 2: Add PCF Control Reference

```bash
# Add the ProgressBarsIndicators control
pac solution add-reference --path ../PCF/ProgressBarsIndicators
```

This:
- Copies the compiled control bundle to the solution
- Registers the control in `Customizations.xml`
- Updates Solution.xml with component references

### Step 3: Build Solution

Compile the managed solution (DLL wrapper for Dataverse deployment).

```bash
# Build in Release mode (creates managed solution)
dotnet build --configuration Release
```

Output: `bin\Release\AxazureProjectMigrator.zip` (managed solution)

For unmanaged solution (for development):
```bash
dotnet build --configuration Debug
```

### Step 4: Export Solution (Optional - for version control)

```bash
# Export managed solution
pac solution export --path ./ProgressBarsIndicators_managed.zip --managed

# Export unmanaged solution (for source control)
pac solution export --path ./ProgressBarsIndicators_unmanaged.zip --unmanaged
```

## Dataverse Deployment

### Method 1: Push via PAC CLI (Development)

Fast deployment for testing in development environments.

```bash
# Authenticate to Dataverse
pac auth create --url https://<environment>.crm.dynamics.com
pac auth select --index 0

# Push control
cd ../PCF/ProgressBarsIndicators
pac pcf push --publisher-prefix axz

# Monitor progress
# The command will display: https://<environment>.crm.dynamics.com/tools/plugins/pluginassembly/<id>
```

**Advantages**: 
- Fast deployment
- Automatic version increment
- No solution packaging needed

**Limitations**:
- Control appears in default publisher
- Not suitable for production

### Method 2: Import Solution (Production)

Deploy as managed solution for production environments.

```bash
# 1. Export solution from development environment (see Step 4 above)

# 2. In target environment, use Power Apps Portal or Power Automate:
#    - Admin Center → Environments → <Environment> → Solutions
#    - Click "Import solution"
#    - Select: Solution/bin/Release/AxazureProjectMigrator.zip
#    - Review dependencies
#    - Click "Import"

# 3. Verify import in Solution list (check version 1.0.0.0+)
```

**Advantages**:
- Production-ready
- Full solution management
- Version tracking
- Rollback capability

**Timeline**: 2-10 minutes depending on environment size

### Method 3: CI/CD Pipeline (Advanced)

Automate deployment via GitHub Actions or Azure Pipelines.

**Example GitHub Actions workflow** (`.github/workflows/deploy-pcf.yml`):

```yaml
name: Deploy ProgressBarsIndicators PCF

on:
  push:
    paths:
      - 'PCF/ProgressBarsIndicators/**'
      - 'Solution/**'

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3
      
      - name: Install PAC CLI
        run: dotnet tool install -g Microsoft.PowerApps.CLI
      
      - name: Build PCF
        run: |
          cd PCF/ProgressBarsIndicators
          npm install
          npm run build
      
      - name: Authenticate to Dataverse
        run: |
          pac auth create \
            --url ${{ secrets.DATAVERSE_URL }} \
            --username ${{ secrets.DATAVERSE_USER }} \
            --password ${{ secrets.DATAVERSE_PASSWORD }}
      
      - name: Push Control
        run: |
          cd PCF/ProgressBarsIndicators
          pac pcf push --publisher-prefix axz
```

**Secrets Required** (set in GitHub):
- `DATAVERSE_URL`: https://environment.crm.dynamics.com
- `DATAVERSE_USER`: Service principal or user account
- `DATAVERSE_PASSWORD`: Authentication password

## Post-Deployment Verification

### 1. Verify Control Registration

```bash
# In Power Apps Portal:
# 1. Navigate to: https://<environment>.crm.dynamics.com/powerapps
# 2. Solutions → Select your solution
# 3. Look for: "Axazure.ProgressBarsIndicators"
# 4. Status: "Active" ✓
```

### 2. Verify Bundle Size

```bash
# Bundle should be < 100 KB (typical: ~16 KB)
dir PCF\out\controls\ProgressBarsIndicators\bundle.js

# Example output:
# -a----  04/12/2026  16:14      16403 bundle.js  ✓
```

### 3. Test on Form

1. Open **Power Apps** → **Model-driven App Designer**
2. Edit a table form
3. Add the **ProgressBarsIndicators** component to a column
4. Configure properties (see README.md)
5. Publish form
6. Test with sample data

## Versioning & Updates

### Increment Version for New Release

Before rebuilding the solution, update the version:

```xml
<!-- Solution/Other/Solution.xml -->
<Version>1.0.0.1</Version>  <!-- Changed from 1.0.0.0 -->
```

Then rebuild:
```bash
cd Solution
dotnet build --configuration Release
```

**Version Convention**: `MAJOR.MINOR.PATCH.BUILD`
- MAJOR: Major feature release
- MINOR: New features/enhancements
- PATCH: Bug fixes
- BUILD: Auto-increment per release

### Rollback Previous Version

```bash
# In Power Apps Portal:
# 1. Solutions → Select your solution
# 2. Right-click → View history (if available)
# 3. Or manually import previous .zip file:
#    Solutions → Import solution → <previous version>
```

## Troubleshooting

### "Control not found" after import

**Solution**:
1. Refresh Power Apps browser
2. Clear browser cache (Ctrl+Shift+Delete)
3. Re-import solution
4. Verify Publisher Prefix matches configuration

### "Solution import failed"

**Check**:
- Dataverse environment is accessible
- Solution.xml is valid XML (no encoding issues)
- Control bundle is present in solution
- No conflicting publisher prefixes in environment

### "Control appears but doesn't load data"

**Check** (see [README.md](../ProgressBarsIndicators/README.md)):
- `host` field is correctly mapped
- `campo1-5` columns exist and are numeric
- Column security allows "Read" access
- Form is in edit/read mode (not create mode)

## File Structure

```
Solution/
├── Other/
│   ├── Solution.xml           (Solution manifest)
│   ├── Customizations.xml     (Control registration)
│   └── [other components]
├── WebResources/
│   └── axz_ProgressBarsIndicators_bundle.js  (Control bundle)
├── bin/
│   ├── Debug/
│   │   └── AxazureProjectMigrator.zip        (Unmanaged)
│   └── Release/
│       └── AxazureProjectMigrator.zip        (Managed - production)
├── Solution.sln               (Visual Studio solution)
└── SOLUTION_DEPLOYMENT.md     (This file)
```

## Related Files

- **PCF Control**: [../PCF/ProgressBarsIndicators/README.md](../PCF/ProgressBarsIndicators/README.md)
- **Manifest**: [../PCF/ProgressBarsIndicators/ControlManifest.Input.xml](../PCF/ProgressBarsIndicators/ControlManifest.Input.xml)
- **Main Index**: [../PCF/ProgressBarsIndicators/index.ts](../PCF/ProgressBarsIndicators/index.ts)

## Support

For issues or questions about the ProgressBarsIndicators control, refer to:
- **Control Documentation**: `README.md` in PCF folder
- **Source Code**: TypeScript files in `PCF/ProgressBarsIndicators/`
- **Build Output**: Compiled bundle in `PCF/out/controls/ProgressBarsIndicators/`

---

**Last Updated**: 2026-12-04  
**Solution Version**: 1.0.0.0  
**Publisher**: Axazure
