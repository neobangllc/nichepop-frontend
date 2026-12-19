/**
 * Why the last send failed, said under the Ask AI box, belongs to the conversation it failed in (task #90):
 * shown only there (null: the new chat), hidden in any other chat, there again on coming back until the
 * next send from it.
 */
export interface ComposerProblem<E> {
  chat: string | null
  error: E
}

/** The reason to show under the box of the conversation `active` (null: the new chat). */
export function problemIn<E>(problem: ComposerProblem<E> | null, active: string | null): E | null {
  return problem && problem.chat === active ? problem.error : null
}

/** Sent from `chat`: its own reason goes; one said in another conversation stays there. */
export function problemAfterSend<E>(problem: ComposerProblem<E> | null, chat: string | null): ComposerProblem<E> | null {
  return problem && problem.chat !== chat ? problem : null
}
