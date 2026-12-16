import { Trash2 } from "lucide-react";
import { useId, useState } from "react";
import type { FormEvent } from "react";
import { Link, useLocation } from "react-router";
import { describeError } from "../api/errors";
import { useComments, useCreateComment, useDeleteComment } from "../api/queries";
import type { Comment } from "../api/types";
import { useAuth } from "../auth/AuthProvider";
import { signInHref } from "../auth/redirect";
import { formatDate } from "../lib/format";
import { Button } from "./Button";
import { ConfirmDialog } from "./ConfirmDialog";
import { InlineError, TextSkeleton } from "./Feedback";
import { CONTROL_CLASS } from "./Field";
import { useToast } from "./Toast";

export const COMMENT_MAX_LENGTH = 2000;
const COUNTER_VISIBLE_FROM = 1800;

const initialOf = (name: string): string => name.trim().charAt(0).toUpperCase() || "?";

const CommentForm = ({ recipeId }: { readonly recipeId: string }) => {
  const [body, setBody] = useState("");
  const create = useCreateComment(recipeId);
  const notify = useToast();
  const fieldId = useId();
  const trimmed = body.trim();

  const onSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (trimmed === "") return;
    create.mutate(trimmed, {
      onSuccess: () => {
        setBody("");
        notify("Comment posted");
      },
    });
  };

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <label htmlFor={fieldId} className="text-sm font-semibold text-ink">
        Add a comment
      </label>
      <textarea
        id={fieldId}
        value={body}
        maxLength={COMMENT_MAX_LENGTH}
        onChange={(event) => setBody(event.target.value)}
        placeholder="How did it go? What would you change next time?"
        className={`${CONTROL_CLASS} min-h-28 py-2.5 leading-relaxed`}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink-faint" aria-live="polite">
          {body.length >= COUNTER_VISIBLE_FROM &&
            `${COMMENT_MAX_LENGTH - body.length} characters left`}
        </p>
        <Button type="submit" busy={create.isPending} disabled={trimmed === ""}>
          Post comment
        </Button>
      </div>
      {create.isError && <InlineError>{describeError(create.error)}</InlineError>}
    </form>
  );
};

interface CommentItemProps {
  readonly comment: Comment;
  readonly own: boolean;
  readonly onDelete: () => void;
}

const CommentItem = ({ comment, own, onDelete }: CommentItemProps) => (
  <article className="flex gap-4 py-5">
    <span
      aria-hidden="true"
      className="flex size-10 shrink-0 items-center justify-center rounded-full bg-leaf-soft font-display text-lg text-leaf"
    >
      {initialOf(comment.authorName)}
    </span>
    <div className="min-w-0 flex-1">
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <h3 className="font-sans text-base font-semibold tracking-normal text-ink">
          {comment.authorName}
        </h3>
        <time dateTime={comment.createdAt} className="text-sm text-ink-faint">
          {formatDate(comment.createdAt)}
        </time>
      </header>
      <p className="mt-1.5 whitespace-pre-wrap break-words text-ink-soft">{comment.body}</p>
    </div>
    {own && (
      <button
        type="button"
        onClick={onDelete}
        aria-label={`Delete your comment from ${formatDate(comment.createdAt)}`}
        className="flex size-10 shrink-0 items-center justify-center rounded-full text-ink-faint hover:bg-chili-soft hover:text-chili"
      >
        <Trash2 className="size-4.5" aria-hidden="true" />
      </button>
    )}
  </article>
);

export const Comments = ({ recipeId }: { readonly recipeId: string }) => {
  const { user, status } = useAuth();
  const location = useLocation();
  const comments = useComments(recipeId);
  const remove = useDeleteComment(recipeId);
  const notify = useToast();
  const [pendingDelete, setPendingDelete] = useState<Comment | null>(null);
  const items = comments.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <section aria-labelledby="comments-heading">
      <h2 id="comments-heading" className="text-heading">
        Comments
      </h2>

      <div className="mt-5">
        {user && <CommentForm recipeId={recipeId} />}
        {status === "signedOut" && (
          <p className="rounded-photo bg-sunken px-5 py-4 text-ink-soft">
            <Link
              to={signInHref(`${location.pathname}#comments-heading`)}
              className="font-semibold text-leaf underline underline-offset-4"
            >
              Sign in
            </Link>{" "}
            to tell other cooks how it went.
          </p>
        )}
      </div>

      {comments.isPending && <TextSkeleton lines={4} className="mt-8" />}

      {comments.isError && (
        <div className="mt-6 flex flex-wrap items-center gap-4">
          <InlineError>The comments did not load. {describeError(comments.error)}</InlineError>
          <Button variant="outline" size="sm" onClick={() => void comments.refetch()}>
            Try again
          </Button>
        </div>
      )}

      {comments.isSuccess && items.length === 0 && (
        <p className="mt-6 text-ink-faint">
          No comments yet. Cook it, then be the first to say how it went.
        </p>
      )}

      {items.length > 0 && (
        <ul className="mt-3 divide-y divide-line">
          {items.map((comment) => (
            <li key={comment.commentId}>
              <CommentItem
                comment={comment}
                own={user?.userId === comment.authorId}
                onDelete={() => {
                  remove.reset();
                  setPendingDelete(comment);
                }}
              />
            </li>
          ))}
        </ul>
      )}

      {comments.hasNextPage && (
        <Button
          variant="outline"
          size="sm"
          className="mt-4"
          busy={comments.isFetchingNextPage}
          onClick={() => void comments.fetchNextPage()}
        >
          Show older comments
        </Button>
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete this comment?"
        body="The comment is removed for everyone. This cannot be undone."
        confirmLabel="Delete comment"
        busy={remove.isPending}
        error={remove.isError ? describeError(remove.error) : undefined}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (!pendingDelete) return;
          remove.mutate(pendingDelete.commentId, {
            onSuccess: () => {
              setPendingDelete(null);
              notify("Comment deleted");
            },
          });
        }}
      />
    </section>
  );
};
