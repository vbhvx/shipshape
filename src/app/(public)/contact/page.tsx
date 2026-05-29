import Cta from '../Cta';
import ContactForm from './ContactForm';

export const metadata = { title: 'Contact | Shipshape' };

export default function ContactPage() {
  return (
    <>
      <div className="space-y-2">
        <h1 className="text-2xl font-bold tracking-tight">Contact</h1>
        <p className="text-sm text-zinc-400 max-w-xl">This form opens your email app with the message filled in. Nothing is saved on our side.</p>
      </div>
      <ContactForm />
      <Cta />
    </>
  );
}
