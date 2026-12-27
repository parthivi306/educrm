import { ChatCircleDots, DoorOpen, EnvelopeSimple, Phone, VideoCamera, WhatsappLogo, ChatText, type Icon } from '@phosphor-icons/react';
import { TRANSPORT_LABEL, type Channel, type Transport } from '../shared/domain.ts';
import { Tag } from './kit.tsx';

export const CHANNEL_ICON: Record<Channel, Icon> = { chat: ChatCircleDots, whatsapp: WhatsappLogo, sms: ChatText, email: EnvelopeSimple, call: Phone, video: VideoCamera, visit: DoorOpen };

/** Says what a channel really is. "Simulated" never looks like the real thing. */
export function TransportTag({ transport }: { transport: Transport }) {
  return <Tag tone={transport === 'live' ? 'good' : transport === 'unavailable' ? 'stop' : 'dashed'}>{TRANSPORT_LABEL[transport]}</Tag>;
}
