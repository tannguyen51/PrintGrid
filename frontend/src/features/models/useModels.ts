import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiClient } from '../../shared/api/apiClient'
import type { ModelInput, ModelQuota, ThreeDModel } from './modelTypes'

export interface ModelUploadProgress {
  percent: number
  loaded: number
  total?: number
}

const MODELS_KEY = ['models'] as const
const QUOTA_KEY = ['models', 'quota'] as const
const searchParam = (s: string) => (s.trim() ? `?search=${encodeURIComponent(s.trim())}` : '')

export function useModels(search: string) {
  return useQuery({
    queryKey: [...MODELS_KEY, search],
    queryFn: () => apiClient.get<ThreeDModel[]>(`/models${searchParam(search)}`).then((r) => r.data),
    refetchInterval: query => query.state.data?.some(model => model.geometryStatus === 'Pending') ? 2_000 : false,
  })
}

export function useModel(modelId: string | undefined) {
  return useQuery({
    queryKey: [...MODELS_KEY, 'detail', modelId],
    enabled: Boolean(modelId),
    queryFn: () => apiClient.get<ThreeDModel>(`/models/${modelId}`).then((r) => r.data),
  })
}

export function useModelQuota() {
  return useQuery({ queryKey: QUOTA_KEY, queryFn: () => apiClient.get<ModelQuota>('/models/quota').then((r) => r.data) })
}

function useInvalidateModels() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: MODELS_KEY })
}

export function useCreateModel() {
  const invalidate = useInvalidateModels()
  return useMutation({
    mutationFn: (input: ModelInput) => apiClient.post<ThreeDModel>('/models', input).then((r) => r.data),
    onSuccess: invalidate,
  })
}

export function useUpdateModel() {
  const invalidate = useInvalidateModels()
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: ModelInput }) =>
      apiClient.put<ThreeDModel>(`/models/${id}`, input).then((r) => r.data),
    onSuccess: invalidate,
  })
}

export function useDeleteModel() {
  const invalidate = useInvalidateModels()
  return useMutation({
    mutationFn: (id: string) => apiClient.delete(`/models/${id}`),
    onSuccess: invalidate,
  })
}

/** Uploads a real 3D model file (STL/OBJ/3MF/GLB) — multipart to POST /models/upload. */
export function useUploadModel() {
  const invalidate = useInvalidateModels()
  return useMutation({
    mutationFn: ({ name, description, tags, file, onProgress }: { name: string; description?: string; tags: string[]; file: File; onProgress?: (progress: ModelUploadProgress) => void }) => {
      const form = new FormData()
      form.append('Name', name)
      if (description) form.append('Description', description)
      // ASP.NET binds IReadOnlyList<string> from repeated form fields with same name.
      tags.forEach((t) => form.append('Tags', t))
      form.append('File', file)
      return apiClient
        .post<ThreeDModel>('/models/upload', form, {
          headers: { 'Content-Type': 'multipart/form-data' },
          onUploadProgress: event => {
            const ratio = event.progress ?? (event.total ? event.loaded / event.total : 0)
            onProgress?.({
              percent: Math.min(100, Math.max(0, Math.round(ratio * 100))),
              loaded: event.loaded,
              total: event.total,
            })
          },
        })
        .then((r) => r.data)
    },
    onSuccess: invalidate,
  })
}
