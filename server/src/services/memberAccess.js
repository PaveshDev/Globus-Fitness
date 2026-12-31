// Staff permissions never imply enrollment or paid status.
export const memberFilter = {
  OR: [{ role: 'MEMBER' }, { role: 'WALK_IN', staffMemberSince: { not: null } }],
}
export function hasMembership(user) {
  return user?.role === 'MEMBER' || (user?.role === 'WALK_IN' && !!user.staffMemberSince)
}
