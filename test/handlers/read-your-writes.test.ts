import { DynamoDBClient, GetItemCommand, QueryCommand } from "@aws-sdk/client-dynamodb";
import { mockClient } from "aws-sdk-client-mock";
import { beforeEach, describe, expect, it } from "vitest";
import { handler as getRating } from "../../functions/get-rating/index";
import { handler as getRecipe } from "../../functions/get-recipe/index";
import { handler as listComments } from "../../functions/list-comments/index";
import { handler as listMyRecipes } from "../../functions/list-my-recipes/index";
import { handler as putRating } from "../../functions/put-rating/index";
import { apiEvent, setHandlerEnv, TEST_CLAIMS, TEST_UUID } from "./helpers";

const ddbMock = mockClient(DynamoDBClient);

beforeEach(() => {
  ddbMock.reset();
  setHandlerEnv();
  ddbMock.on(GetItemCommand).resolves({});
  ddbMock.on(QueryCommand).resolves({ Items: [] });
});

const recipePath = { pathParameters: { recipeId: TEST_UUID } };

/**
 * A person who saves a change looks at the result at once: the page reads the
 * recipe, the comment list, or the rating again. A default DynamoDB read can
 * return the state from before the write, and the page would then show that
 * the change was lost. Each read below is on a table (not on an index), so it
 * can ask for the current state.
 */
describe("reads that follow a write of the same person", () => {
  it("reads one recipe with a consistent read", async () => {
    await getRecipe(apiEvent(recipePath));
    expect(ddbMock.commandCalls(GetItemCommand)[0]?.args[0].input.ConsistentRead).toBe(true);
  });

  it("reads the comments of a recipe with a consistent read", async () => {
    await listComments(apiEvent(recipePath));
    expect(ddbMock.commandCalls(QueryCommand)[0]?.args[0].input.ConsistentRead).toBe(true);
  });

  it("reads the caller's rating with a consistent read", async () => {
    await getRating(apiEvent({ ...recipePath, claims: TEST_CLAIMS }));
    expect(ddbMock.commandCalls(GetItemCommand)[0]?.args[0].input.ConsistentRead).toBe(true);
  });

  it("reads the caller's recipe pointers with a consistent read", async () => {
    await listMyRecipes(apiEvent({ claims: TEST_CLAIMS }));
    expect(ddbMock.commandCalls(QueryCommand)[0]?.args[0].input.ConsistentRead).toBe(true);
  });

  it("reads the old rating and the totals with consistent reads before it writes the new rating", async () => {
    await putRating(apiEvent({ ...recipePath, claims: TEST_CLAIMS, body: { rating: 4 } }));
    const reads = ddbMock.commandCalls(GetItemCommand);
    expect(reads).toHaveLength(2);
    for (const read of reads) {
      expect(read.args[0].input.ConsistentRead).toBe(true);
    }
  });
});
