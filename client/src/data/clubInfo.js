// Public facts shared by the website and the WhatsApp concierge.
export const gymAddress = '6R5R+R7V, 7, Akkaraipattu'
export const directions = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(gymAddress)
export const sessions = [[5, 10], [16, 22]]
const clock = hour => (hour % 12 || 12) + (hour < 12 ? ' AM' : ' PM')
export const sessionTimes = sessions.map(([start, end]) => clock(start) + ' – ' + clock(end))
export const openingDays = 'Monday – Saturday'
export const closedDay = 'Closed on Sundays'
export const hours = sessionTimes.join(' · ')
