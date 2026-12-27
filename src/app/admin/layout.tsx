import type { Metadata } from 'next'
import { Manrope } from 'next/font/google'
import { ReactNode } from 'react'
import '../globals.css'
import { AdminSessionRefresh } from '@/components/admin/AdminSessionRefresh'

const sans = Manrope({
  variable: '--font-geist-sans',
  subsets: ['latin'],
  display: 'swap',
})

export const metadata: Metadata = {
  title: 'Admin Portal | OnlineDoctorNote',
  formatDetection: {
    email: false,
    address: false,
    telephone: false,
  },
  robots: {
    index: false,
    follow: false,
  },
}

export default function AdminRootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-US">
      <body className={`${sans.variable} antialiased`}>
        <div className="min-h-dvh bg-white">
          <AdminSessionRefresh />
          {children}
        </div>
      </body>
    </html>
  )
}
