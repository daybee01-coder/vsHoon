/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

declare function acquireVsCodeApi<Message, State>(): {
	postMessage(message: Message): void;
	getState(): State | undefined;
	setState(state: State): void;
};

export const labels = JSON.parse(document.getElementById('labels')!.textContent!) as Record<string, string>;
export const app = document.getElementById('app')!;

export function channel<Message, State = undefined>(): ReturnType<typeof acquireVsCodeApi<Message, State>> {
	return acquireVsCodeApi<Message, State>();
}
