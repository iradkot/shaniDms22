/** Native builds have no print path, so the report shows no print button. */
export const printReport: (() => void) | undefined = undefined;

export const useReportPrinting = (_reportNodeId: string): void => undefined;
