import { Body, Container, Head, Html, Preview, Section, Text } from '@react-email/components'
import { Tailwind } from '@react-email/tailwind'
import { currentYearET } from '@/lib/dates'
import { EmailText } from './EmailText'

const PARAGRAPHS = [
  'Hello,',
  'The doctor has completed your Amazon Health Care Provider Form, and we have attached it to this email. You may submit this form to your HR department if additional documentation is requested. Your note has been sent in a separate email.',
  'Your employer may also request that you complete a form titled Authorization to Obtain and Disclose Information. This form should be completed by you, the employee, using the following provider information:',
  'Provider’s Name and Credentials: Jason Buchwald, MD\nSpecialty: Urgent Care / Telehealth\nAddress: 20774 NE 32nd Avenue, Miami, Florida 33180\nPhone: 888-597-8420\nFax: 888-597-8820',
  'Please let us know if we can assist with anything further.',
  'Thank you,\nThe OnlineDoctorNote Team',
]

export const AmazonFormEmail = () => (
  <Html>
    <Head />
    <Preview>Your completed Amazon Health Care Provider Form is attached</Preview>
    <Tailwind>
      <Body className="bg-gray-50 font-sans">
        <Container className="mx-auto my-8 max-w-2xl">
          <Section className="rounded-t-2xl border-b border-gray-200 bg-white px-8 py-4">
            <Text className="m-0 text-2xl font-bold" style={{ color: '#009ed9' }}>
              OnlineDoctorNote
            </Text>
          </Section>
          <Section className="bg-white px-8 py-8">
            {PARAGRAPHS.map((paragraph) => (
              <Text key={paragraph} className="mb-6 text-base leading-relaxed text-gray-700">
                <EmailText>{paragraph}</EmailText>
              </Text>
            ))}
          </Section>
          <Section className="rounded-b-2xl bg-gray-100 px-8 py-6">
            <Text className="m-0 text-center text-xs leading-relaxed text-gray-600">
              © {currentYearET()} Online Doctor&apos;s Note. All rights reserved.
              <br />
              Professional medical documentation services you can trust.
            </Text>
          </Section>
        </Container>
      </Body>
    </Tailwind>
  </Html>
)

export default AmazonFormEmail
