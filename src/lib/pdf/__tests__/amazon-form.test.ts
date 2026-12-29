import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { PDFDocument, PDFRawStream } from 'pdf-lib'
import { instantOf } from '@/lib/dates'
import { generateAmazonFormPDF } from '../amazon-form'

const day = (value: string) => new Date(`${value}T00:00:00.000Z`)

const fill = (condition: string, patientFirstName = 'Testy') =>
  generateAmazonFormPDF({
    submission: {
      patientFirstName,
      patientLastName: 'McSample',
      patientDateOfBirth: day('1990-05-15'),
      firstDayOff: day('2026-12-30'),
      lastDayOff: day('2026-12-31'),
    },
    condition,
    evaluationDate: day('2026-12-29'),
    signedAt: instantOf(new Date('2026-12-30T03:00:00.000Z')),
  })

async function drawnText(pdf: Buffer): Promise<string[]> {
  const loaded = await PDFDocument.load(pdf)
  return loaded.context
    .enumerateIndirectObjects()
    .flatMap(([, object]) => (object instanceof PDFRawStream ? [Buffer.from(object.contents)] : []))
    .flatMap((contents) => {
      try {
        return [inflateSync(contents).toString('latin1')]
      } catch {
        return []
      }
    })
    .flatMap((stream) => Array.from(stream.matchAll(/<([0-9A-F]+)> Tj/g)))
    .map(([, hex]) => Buffer.from(hex, 'hex').toString('latin1'))
}

describe('generateAmazonFormPDF', () => {
  it('prints the patient, the answer and a return date the day after the last day off', async () => {
    const text = await drawnText(await fill('acute illness'))

    expect(text).toEqual(
      expect.arrayContaining(['Testy McSample', 'acute illness', 'January 1, 2027', '12/29/2026'])
    )
    expect(text.join(' ')).toContain('01 01 2027 12 29 2026 12 29 2026 N/A 12 30 2026')
  })

  it('refuses text that does not fit or cannot be printed', async () => {
    await expect(fill('very long answer '.repeat(40))).rejects.toThrow(/A2 answer is too long/)
    await expect(fill('acute illness', '李')).rejects.toThrow(/cannot print the character/)
  })
})
