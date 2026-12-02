// A player's personal details: gender, date of birth, city and state.
// Gender and date of birth are demographics: private to the player, never shown against a name.

/** Mirrors the users_gender_check constraint. 'prefer_not_to_say' is a real answer, not a blank. */
export const GENDERS = ['male', 'female', 'other', 'prefer_not_to_say'] as const;
export type Gender = (typeof GENDERS)[number];

export const GENDER_LABEL: Record<Gender, string> = {
  male: 'Male',
  female: 'Female',
  other: 'Other',
  prefer_not_to_say: 'Prefer not to say',
};

/** Stamped as users.consent_version when a player enters their own gender or date of birth. */
export const SELF_PROFILE_CONSENT_VERSION = 'self-profile-2026-12';

/** Youngest and oldest ages a date of birth may give. */
export const PROFILE_AGE_MIN = 5;
export const PROFILE_AGE_MAX = 100;

export const PROFILE_CITY_MAX = 80;

/** India's 28 states and 8 union territories. */
export const INDIAN_STATES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa', 'Gujarat', 'Haryana',
  'Himachal Pradesh', 'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur',
  'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana',
  'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
  'Andaman and Nicobar Islands', 'Chandigarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi',
  'Jammu and Kashmir', 'Ladakh', 'Lakshadweep', 'Puducherry',
] as const;
export type IndianState = (typeof INDIAN_STATES)[number];

/** Whole years between a YYYY-MM-DD birth date and today. */
export function ageFrom(dob: string, today = new Date()): number {
  const [y, m, d] = dob.slice(0, 10).split('-').map(Number);
  let age = today.getFullYear() - y;
  if (today.getMonth() + 1 < m || (today.getMonth() + 1 === m && today.getDate() < d)) age -= 1;
  return age;
}

/** A real YYYY-MM-DD date giving an age within the allowed range. */
export function isProfileDob(dob: string, today = new Date()): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) return false;
  const t = new Date(`${dob}T00:00:00Z`);
  if (Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== dob) return false;
  const age = ageFrom(dob, today);
  return age >= PROFILE_AGE_MIN && age <= PROFILE_AGE_MAX;
}
