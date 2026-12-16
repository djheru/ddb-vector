export interface ReadinessProperties {
  ServiceToken?: string;
  TableName: string;
  IndexName: string;
}

export interface OnEventRequest {
  RequestType: "Create" | "Update" | "Delete";
  PhysicalResourceId?: string;
  ResourceProperties: ReadinessProperties;
}

export interface OnEventResponse {
  PhysicalResourceId?: string;
}

/**
 * This resource owns nothing. The table resource creates and deletes the
 * vector index. This handler only gives CloudFormation a physical id;
 * `is-complete.ts` then holds the deployment until the index is ready.
 */
export const handler = async (event: OnEventRequest): Promise<OnEventResponse> => {
  // The provider framework rejects a Delete response that changes the id.
  if (event.RequestType === "Delete") return { PhysicalResourceId: event.PhysicalResourceId };

  const { TableName, IndexName } = event.ResourceProperties;
  return { PhysicalResourceId: `${TableName}/${IndexName}` };
};
