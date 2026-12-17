import { AppError, unauthorized } from "../../lib/errors.ts";
import { EmailTakenError, type AuthRepository, type AuthUser, type AuthWorkspace } from "./auth.repository.ts";
import type { LoginInput, RegisterInput } from "./auth.schemas.ts";
import { hashPassword, verifyAgainstDummy, verifyPassword } from "./password.ts";
import type { SessionService } from "./session.service.ts";

export interface AuthResult {
  user: AuthUser;
  token: string;
  expiresAt: Date;
}

const invalidCredentials = () => new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");

export class AuthService {
  constructor(
    private readonly repo: AuthRepository,
    private readonly sessions: SessionService,
  ) {}

  async register(input: RegisterInput): Promise<AuthResult> {
    // Hash outside the transaction: argon2 is slow and shouldn't hold a DB connection.
    const passwordHash = await hashPassword(input.password);
    const { token, record } = this.sessions.newSession();
    try {
      const user = await this.repo.registerUser({
        email: input.email,
        passwordHash,
        name: input.name,
        workspaceName: `${input.name}'s workspace`,
        session: record,
      });
      return { user, token, expiresAt: record.expiresAt };
    } catch (err) {
      if (err instanceof EmailTakenError) {
        throw new AppError(409, "EMAIL_TAKEN", "An account with this email already exists");
      }
      throw err;
    }
  }

  async login(input: LoginInput): Promise<AuthResult> {
    const found = await this.repo.findUserByEmail(input.email);
    if (!found) {
      await verifyAgainstDummy(input.password);
      throw invalidCredentials();
    }
    if (!(await verifyPassword(found.passwordHash, input.password))) throw invalidCredentials();

    const { passwordHash: _omit, ...user } = found;
    const session = await this.sessions.create(user.id);
    return { user, ...session };
  }

  async me(userId: string): Promise<{ user: AuthUser; workspace: AuthWorkspace }> {
    const result = await this.repo.findUserWithWorkspace(userId);
    if (!result) throw unauthorized();
    return result;
  }
}
