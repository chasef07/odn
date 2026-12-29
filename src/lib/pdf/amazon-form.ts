import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PDFDocument, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib'
import type { Submission } from '@/db/types'
import {
  addDays,
  dateOnlyFromUtcDate,
  formatDateOnly,
  todayET,
  type DateOnly,
  type Instant,
} from '@/lib/dates'
import { formatReferenceId } from './generate-pdf'

const PROVIDER = {
  name: 'Jason Buchwald, MD',
  practice: 'Urgent Care / Telehealth',
  phone: '888-597-8420',
  address: '20774 NE 32nd Avenue, Aventura, FL 33180',
  hours: 'M-S 8a-5p',
  fax: '888-597-8820',
}

const TEXT_SIZE = 10
const SMALLEST_TEXT_SIZE = 7
const WIDE_DATE = { step: 29.72, blank: 25, size: 10 }
const NARROW_DATE = { step: 24.72, blank: 20, size: 8.5 }

type Line = { x: number; y: number; width: number }

export type AmazonFormAnswers = {
  submission: Pick<
    Submission,
    'patientFirstName' | 'patientLastName' | 'patientDateOfBirth' | 'firstDayOff' | 'lastDayOff'
  >
  condition: string
  evaluationDate: Date
  signedAt: Instant
}

function printable(font: PDFFont, text: string): string {
  const known = new Set(font.getCharacterSet())
  const isKnown = (char: string) => known.has(char.codePointAt(0) ?? 0)
  return Array.from(text.trim().replace(/\s+/g, ' ').normalize('NFC'))
    .map((char) => {
      if (isKnown(char)) return char
      const plain = char.normalize('NFKD').replace(/\p{M}/gu, '')
      if (plain && Array.from(plain).every(isKnown)) return plain
      throw new Error(`The Amazon form cannot print the character "${char}"`)
    })
    .join('')
}

function wrap(font: PDFFont, text: string, size: number, lines: Line[]): string[] | null {
  const words = text.split(' ')
  const wrapped: string[] = []
  for (const { width } of lines) {
    let line = ''
    while (words.length > 0) {
      const next = line ? `${line} ${words[0]}` : words[0]
      if (font.widthOfTextAtSize(next, size) > width) break
      line = next
      words.shift()
    }
    wrapped.push(line)
  }
  return words.length === 0 ? wrapped : null
}

function writer(page: PDFPage, font: PDFFont) {
  const fromTop = (y: number) => page.getHeight() - y

  return {
    text(label: string, value: string, ...layouts: Line[][]) {
      const text = printable(font, value)
      for (const lines of layouts) {
        const smallest = lines === layouts.at(-1) ? SMALLEST_TEXT_SIZE : TEXT_SIZE - 1
        for (let size = TEXT_SIZE; size >= smallest; size -= 0.5) {
          const wrapped = wrap(font, text, size, lines)
          if (!wrapped) continue
          wrapped.forEach((line, index) => {
            page.drawText(line, { x: lines[index].x, y: fromTop(lines[index].y), size, font })
          })
          return
        }
      }
      throw new Error(`${label} is too long for the Amazon form. Shorten it and try again`)
    },
    date(day: DateOnly, x: number, y: number, blanks: typeof WIDE_DATE) {
      const [year, month, date] = day.split('-')
      ;[month, date, year].forEach((part, index) => {
        const inset = (blanks.blank - font.widthOfTextAtSize(part, blanks.size)) / 2
        page.drawText(part, {
          x: x + index * blanks.step + inset,
          y: fromTop(y),
          size: blanks.size,
          font,
        })
      })
    },
    check(x: number, y: number) {
      page.drawSvgPath('M -3.5 -4 L -1 -0.5 L 4 -9', { x, y: fromTop(y), borderWidth: 1.4 })
    },
  }
}

export function amazonReturnDay(lastDayOff: Date): DateOnly {
  return addDays(dateOnlyFromUtcDate(lastDayOff), 1)
}

export function generateAmazonFormFilename(submissionId: string): string {
  return `amazon-health-care-provider-form-${formatReferenceId(submissionId)}.pdf`
}

export async function generateAmazonFormPDF({
  submission,
  condition,
  evaluationDate,
  signedAt,
}: AmazonFormAnswers): Promise<Buffer> {
  const assets = join(process.cwd(), 'src', 'lib', 'pdf', 'assets')
  const [blank, initialsImage, signatureImage] = await Promise.all([
    readFile(join(assets, 'amazon-provider-form.pdf')),
    readFile(join(assets, 'provider-initials.png')),
    readFile(join(process.cwd(), 'public', 'images', 'doctor-signature.png')),
  ])
  const pdf = await PDFDocument.load(blank)
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const initials = await pdf.embedPng(initialsImage)
  const signature = await pdf.embedPng(signatureImage)
  const [first, second] = pdf.getPages()
  const front = writer(first, font)
  const back = writer(second, font)

  const leaveStart = dateOnlyFromUtcDate(submission.firstDayOff)
  const returnDay = amazonReturnDay(submission.lastDayOff)
  const visit = dateOnlyFromUtcDate(evaluationDate)

  front.text(
    'The patient name',
    `${submission.patientFirstName} ${submission.patientLastName}`,
    [{ x: 153, y: 184, width: 152 }],
    [
      { x: 153, y: 178, width: 152 },
      { x: 153, y: 188, width: 152 },
    ]
  )
  const headerDate = (day: DateOnly, x: number, y: number) =>
    front.text('A date', formatDateOnly(day), [{ x, y, width: 130 }])
  headerDate(dateOnlyFromUtcDate(submission.patientDateOfBirth), 438, 184)
  headerDate(leaveStart, 153, 240)
  headerDate(returnDay, 438, 240)

  front.check(426, 306)
  front.check(76.8, 561)
  front.text(
    'The A2 answer',
    condition,
    [{ x: 38, y: 578, width: 536 }],
    [
      { x: 162, y: 561, width: 412 },
      { x: 38, y: 578, width: 536 },
    ]
  )
  front.check(438.4, 592)

  front.date(returnDay, 277, 624.5, WIDE_DATE)
  front.date(visit, 121.74, 641, NARROW_DATE)
  front.date(visit, 261.44, 641, NARROW_DATE)
  front.text('The next visit', 'N/A', [{ x: 433, y: 641, width: 20 }])
  front.check(76.8, 674.5)
  front.date(leaveStart, 170.18, 690.5, WIDE_DATE)

  back.check(49.2, 156.3)
  back.date(returnDay, 278.38, 156, WIDE_DATE)

  const certified = (value: string, x: number, y: number, width: number) =>
    back.text('Section D', value, [{ x, y, width }])
  certified(PROVIDER.name, 54, 273.5, 186)
  certified(PROVIDER.practice, 254, 273.5, 142)
  certified(PROVIDER.phone, 411, 273.5, 150)
  certified(PROVIDER.address, 54, 310, 186)
  certified(PROVIDER.hours, 254, 310, 142)
  certified(PROVIDER.fax, 411, 310, 150)
  certified(formatDateOnly(todayET(signedAt), 'numeric'), 411, 347, 150)

  second.drawImage(signature, { x: 150, y: 792 - 370, ...signature.scaleToFit(100, 44) })
  first.drawImage(initials, { x: 547, y: 792 - 728, ...initials.scaleToFit(12, 22) })
  second.drawImage(initials, { x: 547, y: 792 - 757, ...initials.scaleToFit(12, 22) })

  return Buffer.from(await pdf.save())
}
