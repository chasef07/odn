import type { ReactNode } from 'react'
import {
  Body,
  Container,
  Head,
  Heading,
  Html,
  Preview,
  Section,
  Text,
  Link,
  Hr,
} from '@react-email/components'
import { Tailwind } from '@react-email/tailwind'
import {
  DATES_EXCEED_ALLOWED_RANGE_REASON,
  DEFAULT_MAYBE_REASON,
  MORE_INFO_NEEDED_REASON,
  getMaybeEmailMessage,
  type MaybeApprovedDays,
  type MaybeReason,
} from '@/lib/maybe-reasons'
import { currentYearET } from '@/lib/dates'
import { EmailText } from './EmailText'

interface MaybeEmailProps {
  patientName: string
  reason: MaybeReason
  approvedDays?: MaybeApprovedDays | null
}

const namedGreeting = (patientName: string) => (
  <>
    Hi <strong>{patientName}</strong>,
  </>
)

const teamSignature = (
  <>
    <br />
    OnlineDoctorNote
  </>
)

function MaybeLayout({
  preview,
  greeting,
  signature,
  children,
}: {
  preview: string
  greeting: ReactNode
  signature: ReactNode
  children: ReactNode
}) {
  const currentYear = currentYearET()

  return (
    <Html>
      <Head />
      <Preview>{preview}</Preview>
      <Tailwind>
        <Body className="bg-gray-50 font-sans">
          <Container className="mx-auto my-8 max-w-2xl">
            <Section className="rounded-t-2xl border-b border-gray-200 bg-white px-8 py-4">
              <Text className="m-0 text-2xl font-bold" style={{ color: '#009ed9' }}>
                OnlineDoctorNote
              </Text>
            </Section>

            <Section className="bg-white px-8 py-8">
              <Text className="mb-6 text-base leading-relaxed text-gray-900">{greeting}</Text>

              {children}

              <Text className="mb-6 text-base leading-relaxed text-gray-700">
                Thank you,
                {signature}
              </Text>

              <Hr className="my-8 border-gray-200" />

              <Section className="mt-8 rounded-xl bg-gray-50 p-6">
                <Heading className="m-0 mb-2 text-base font-bold text-gray-900">Need Help?</Heading>
                <Text className="m-0 text-sm leading-relaxed text-gray-700">
                  If you have questions, our support team is ready to assist you at{' '}
                  <Link
                    href="mailto:hello@onlinedoctornote.com"
                    className="font-medium no-underline"
                    style={{ color: '#009ed9' }}
                  >
                    hello@onlinedoctornote.com
                  </Link>
                </Text>
              </Section>
            </Section>

            <Section className="rounded-b-2xl bg-gray-100 px-8 py-6">
              <Text className="m-0 text-center text-xs leading-relaxed text-gray-600">
                © {currentYear} Online Doctor&apos;s Note. All rights reserved.
                <br />
                Professional medical documentation services you can trust.
              </Text>
            </Section>
          </Container>
        </Body>
      </Tailwind>
    </Html>
  )
}

export const MaybeEmail = ({
  patientName = 'Patient',
  reason = DEFAULT_MAYBE_REASON,
  approvedDays = null,
}: MaybeEmailProps) => {
  const isDatesExceedAllowedRange = reason === DATES_EXCEED_ALLOWED_RANGE_REASON
  const isMoreInfoNeeded = reason === MORE_INFO_NEEDED_REASON
  const messageParagraphs = getMaybeEmailMessage({ reason, approvedDays })

  return (
    <MaybeLayout
      preview={
        isMoreInfoNeeded
          ? 'More information is needed for your doctor’s note request'
          : 'Your doctor’s note request is under review'
      }
      greeting={isDatesExceedAllowedRange ? 'Hello,' : namedGreeting(patientName)}
      signature={!isDatesExceedAllowedRange && teamSignature}
    >
      <Section className="my-8 rounded-2xl bg-white p-6" style={{ border: '2px solid #009ed9' }}>
        <Text className="m-0 mb-2 text-sm font-semibold tracking-wide text-gray-700 uppercase">
          Review Update
        </Text>
        <Heading className="m-0 mb-3 text-xl font-bold text-gray-900">
          {isMoreInfoNeeded ? 'More information needed' : 'Additional review needed'}
        </Heading>
        {messageParagraphs.map((paragraph, index) => (
          <Text
            key={paragraph}
            className={`text-base leading-relaxed text-gray-700 ${
              index === messageParagraphs.length - 1 ? 'm-0' : 'm-0 mb-4'
            }`}
          >
            <EmailText>{paragraph}</EmailText>
          </Text>
        ))}
      </Section>
    </MaybeLayout>
  )
}

export const MaybeReminderEmail = ({
  patientName = 'Patient',
  text,
}: {
  patientName: string
  text: string
}) => (
  <MaybeLayout preview={text} greeting={namedGreeting(patientName)} signature={teamSignature}>
    <Text className="mb-6 text-base leading-relaxed text-gray-700">{text}</Text>
  </MaybeLayout>
)

export default MaybeEmail
