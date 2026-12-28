import { createWhatsAppUrl } from '../../utils/whatsapp.js'
import Icon from './Icon.jsx'

export default function SendAdmissionSlip({ user }) {
  const url = createWhatsAppUrl(
    import.meta.env.VITE_ADMIN_WHATSAPP_NUMBER,
    `Hi Globus Fitness, please verify my Rs. 2,500 admission payment.\nMember: ${user.name}\nRegistered phone: +${user.phone}`,
  )
  if (!url) return <p>Upload your receipt on the Payments page for admin review.</p>
  return (
    <div className="admission-chat">
      <a className="button button-primary" href={url} target="_blank" rel="noopener noreferrer">
        <Icon name="chat" /> Send slip on WhatsApp
      </a>
      <p>Attach your receipt photo or PDF in WhatsApp before sending. The admin will check the transfer before activating your membership.</p>
    </div>
  )
}
