import { IInputs, IOutputs } from "./generated/ManifestTypes";
import * as React from "react";
import { RiskDashboard, IRiskDashboardProps } from "./RiskDashboard";
import { mapRiskDataset } from "./services/RiskDatasetMapper";

interface ModeWithContextInfo {
    contextInfo?: { entityRecordName?: string };
}

export class RiskMatrix implements ComponentFramework.ReactControl<IInputs, IOutputs> {
    private context?: ComponentFramework.Context<IInputs>;
    private isLoadingNextPage = false;
    private sawNextPageLoading = false;
    private recordCountAtPageRequest = 0;

    public init(
        context: ComponentFramework.Context<IInputs>,
        _notifyOutputChanged: () => void,
        _state: ComponentFramework.Dictionary
    ): void {
        this.context = context;
        context.mode.trackContainerResize(true);
    }

    public updateView(context: ComponentFramework.Context<IInputs>): React.ReactElement {
        this.context = context;
        const dataset = context.parameters.riskDataSet;
        const recordIds = dataset.sortedRecordIds;

        if (this.isLoadingNextPage) {
            if (dataset.loading) {
                this.sawNextPageLoading = true;
            } else if (
                dataset.error
                || recordIds.length > this.recordCountAtPageRequest
                || !dataset.paging.hasNextPage
                || this.sawNextPageLoading
            ) {
                this.isLoadingNextPage = false;
                this.sawNextPageLoading = false;
            }
        }

        if (!this.isLoadingNextPage && !dataset.loading && !dataset.error && dataset.paging.hasNextPage) {
            this.isLoadingNextPage = true;
            this.recordCountAtPageRequest = recordIds.length;
            dataset.paging.loadNextPage();
        }

        const props: IRiskDashboardProps = {
            risks: mapRiskDataset(recordIds, dataset.records, dataset.columns, (key) => context.resources.getString(key)),
            getString: (key) => context.resources.getString(key),
            loading: dataset.loading || this.isLoadingNextPage,
            loadError: dataset.error,
            recordName: (context.mode as unknown as ModeWithContextInfo).contextInfo?.entityRecordName,
            allocatedWidth: context.mode.allocatedWidth,
            allocatedHeight: context.mode.allocatedHeight,
            onOpenRisk: (riskId: string) => this.openRisk(riskId),
        };
        return React.createElement(RiskDashboard, props);
    }

    public getOutputs(): IOutputs {
        return {};
    }

    public destroy(): void {
        this.context = undefined;
    }

    private async openRisk(riskId: string): Promise<void> {
        if (!this.context) {
            throw new Error("The PCF context is not available.");
        }
        await this.context.navigation.openForm({
            entityName: "msdyn_projectrisk",
            entityId: riskId,
        });
    }
}
