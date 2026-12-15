import mongoose, { Document, Schema, Types } from 'mongoose';
import { ROLE_NAMES, RoleName } from '../constants/roles';

export interface IUser extends Document {
  _id: Types.ObjectId;
  email: string;
  passwordHash: string;
  name: string;
  displayName?: string;
  jobTitle?: string;
  department?: string;
  avatarUrl?: string;
  role: RoleName;
  workspaceIds: Types.ObjectId[];
  activeWorkspaceId?: Types.ObjectId;
  isActive: boolean;
  mustChangePassword: boolean;
  /** SSO subject from Tenneo / OIDC (`sub`). */
  tenneoSub?: string;
  authProvider?: 'local' | 'tenneo';
  passwordResetToken?: string;
  passwordResetExpires?: Date;
  refreshTokenHash?: string;
  refreshTokenFamily?: string;
  lastLoginAt?: Date;
  createdBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUser>(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    passwordHash: { type: String, required: true, select: false },
    name: { type: String, required: true, trim: true },
    displayName: { type: String, trim: true },
    jobTitle: { type: String, trim: true },
    department: { type: String, trim: true },
    avatarUrl: { type: String },
    role: {
      type: String,
      enum: ROLE_NAMES,
      required: true,
      index: true,
    },
    workspaceIds: [{ type: Schema.Types.ObjectId, ref: 'Workspace', index: true }],
    activeWorkspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace' },
    isActive: { type: Boolean, default: true, index: true },
    mustChangePassword: { type: Boolean, default: false },
    tenneoSub: { type: String, sparse: true, unique: true },
    authProvider: {
      type: String,
      enum: ['local', 'tenneo'],
      default: 'local',
    },
    passwordResetToken: { type: String, select: false },
    passwordResetExpires: { type: Date, select: false },
    refreshTokenHash: { type: String, select: false },
    refreshTokenFamily: { type: String, select: false },
    lastLoginAt: { type: Date },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

userSchema.index({ role: 1, isActive: 1 });

export const User = mongoose.model<IUser>('User', userSchema);
