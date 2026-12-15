import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../../app/AuthContext'
import { apiClient } from '../../shared/api/apiClient'

/** Mirrors NotificationsController.NotificationDto. */
export interface NotificationItem {
  id: string
  title: string
  message: string
  /** 'order' | 'model' | 'work-queue' | 'cura-profile' | … */
  type: string
  link: string | null
  createdAtUtc: string
  readAtUtc: string | null
}

export interface NotificationList {
  items: NotificationItem[]
  unreadCount: number
}

/** One cache entry per account, shared by the navbar bell and the notifications page. */
export const notificationsKey = (userId: string | undefined) => ['notifications', userId] as const

export function useNotifications() {
  const { isAuthenticated, user } = useAuth()
  return useQuery({
    queryKey: notificationsKey(user?.id),
    queryFn: async () => {
      const { data } = await apiClient.get<NotificationList>('/notifications')
      return data
    },
    enabled: isAuthenticated,
    staleTime: 15_000,
    // SignalR pushes refreshes; polling is the fallback if the hub connection drops.
    refetchInterval: 60_000,
  })
}

export function useMarkNotificationRead() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  return useMutation({
    mutationFn: (id: string) => apiClient.patch(`/notifications/${id}/read`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: notificationsKey(user?.id) }),
  })
}

export function useMarkAllNotificationsRead() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  return useMutation({
    mutationFn: () => apiClient.post('/notifications/read-all'),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: notificationsKey(user?.id) }),
  })
}

/** Customers have their own page; every staff role shares the staff shell. */
export function useNotificationsPagePath(): string {
  const { user } = useAuth()
  return user?.roles.includes('Customer') ? '/notifications' : '/staff/notifications'
}

export function formatNotificationTime(value: string): string {
  return new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value))
}
