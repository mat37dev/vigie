/** The notice of a sign-out that did not go through: the member is still signed in. */
export function SignOutFailed({ message }: { message: string }) {
  return (
    <p role="alert" className="m-0 border-l-4 border-error bg-surface px-3.5 py-2.5 font-bold text-error">
      {message}
    </p>
  );
}
