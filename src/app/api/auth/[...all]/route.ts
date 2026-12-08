import { getAuth } from "@/auth/auth";

// The auth instance is created lazily so that importing this module (during the
// build, for instance) never needs a database or a secret.
function handle(request: Request): Promise<Response> {
  return getAuth().handler(request);
}

export { handle as GET, handle as POST };
