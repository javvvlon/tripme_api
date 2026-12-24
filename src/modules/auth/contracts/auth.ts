import type { IRights } from '~/modules/auth/rules/access.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */

export enum UserRole {
  Client = 'CLIENT',
  Agent = 'AGENT',
  Freelancer = 'FREELANCER',
  Manager = 'MANAGER',
  Admin = 'ADMIN',
  Finance = 'FINANCE',
  Product = 'PRODUCT',
  MarketingLead = 'MARKETING_LEAD',
  Marketing = 'MARKETING',
  Operations = 'OPERATIONS',
}

export const AGENT_ROLES = [UserRole.Agent, UserRole.Freelancer, UserRole.Manager, UserRole.Admin]

export interface ILoginData {
  email: string
  password: string
}

export interface ISignupData {
  email: string
  password: string
  firstName: string
  lastName: string
  phoneNumber: string
  consent: boolean
}

export interface IUserRaw {
  id: string
  email: string
  first_name: string
  last_name: string
  phone_number: string
  role: UserRole
  is_verified: boolean
  phone_verified: boolean
  has_password: boolean
  access?: string[]
}

export interface ITokenPair {
  access_token: string
  refresh_token: string
}

export interface IPhoneLoginTokens extends ITokenPair {
  is_new: boolean
}

export interface IPhoneCodeSent {
  sent: true
  resend_in: number
  expires_in: number
  length: number
}

export interface IAuthCapabilities {
  email: boolean
  sms: boolean
  phone_login: boolean
  email_login: boolean
}

export interface IAccessTokenClaims extends IRights {
  sub: string
  email: string
}
