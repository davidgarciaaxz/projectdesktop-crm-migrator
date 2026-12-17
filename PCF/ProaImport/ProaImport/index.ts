import { IInputs, IOutputs } from "./generated/ManifestTypes";
import { ProaImportApp } from "./components/ProaImportApp";
import * as React from "react";

export class ProaImport implements ComponentFramework.ReactControl<IInputs, IOutputs> {
    /**
     * Empty constructor.
     */
    constructor() {
        // Empty
    }

    /**
     * Used to initialize the control instance. Part 1 has no remote calls and writes nothing back.
     */
    public init(
        context: ComponentFramework.Context<IInputs>,
        notifyOutputChanged: () => void,
        state: ComponentFramework.Dictionary
    ): void {
        // Nothing to initialize
    }

    /**
     * Called when any value in the property bag has changed.
     * @returns ReactElement root react element for the control
     */
    public updateView(context: ComponentFramework.Context<IInputs>): React.ReactElement {
        return React.createElement(ProaImportApp, { context });
    }

    /**
     * Part 1 does not write to the bound property.
     */
    public getOutputs(): IOutputs {
        return {};
    }

    /**
     * Called when the control is to be removed from the DOM tree.
     */
    public destroy(): void {
        // Nothing to clean up
    }
}
