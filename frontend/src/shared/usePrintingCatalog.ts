import { useQuery } from '@tanstack/react-query'
import { apiClient } from './api/apiClient'
import type { PrintingCatalog } from './materialCatalog'

export function usePrintingCatalog() {
  return useQuery({
    queryKey: ['printing-catalog'],
    queryFn: async () => (await apiClient.get<PrintingCatalog>('/printing-catalog')).data,
  })
}
