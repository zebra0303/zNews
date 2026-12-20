import type { Metadata } from 'next';
import { AdminDashboard } from '@/components/admin-dashboard';

export const metadata: Metadata = {
  title: '관리자 — zNews',
  description: 'Top 30 관심 키워드 랭킹 편집, 제외 필터 규칙 관리 및 시간 감쇠 알고리즘 설정.',
};

export default function AdminPage() {
  return <AdminDashboard />;
}
