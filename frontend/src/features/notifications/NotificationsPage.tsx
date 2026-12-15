import { useState } from 'react'
import {
  Alert,
  Badge,
  Box,
  Button,
  Card,
  CardActionArea,
  CardContent,
  Chip,
  CircularProgress,
  Snackbar,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material'
import {
  AssignmentRounded,
  MarkEmailReadRounded,
  NotificationsRounded,
  ViewInArRounded,
  InfoRounded,
  ReceiptLongRounded,
} from '@mui/icons-material'
import { useNavigate } from 'react-router-dom'
import {
  formatNotificationTime,
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useNotifications,
  type NotificationItem,
} from './useNotifications'

type Filter = 'all' | 'unread'

const typeIcon: Record<string, React.ReactNode> = {
  order: <ReceiptLongRounded />,
  model: <ViewInArRounded />,
  'work-queue': <AssignmentRounded />,
}

export default function NotificationsPage() {
  const navigate = useNavigate()
  const notificationsQuery = useNotifications()
  const markRead = useMarkNotificationRead()
  const markAllRead = useMarkAllNotificationsRead()
  const [filter, setFilter] = useState<Filter>('all')

  const all = notificationsQuery.data?.items ?? []
  const unreadCount = notificationsQuery.data?.unreadCount ?? 0
  const notifications = filter === 'unread' ? all.filter((n) => !n.readAtUtc) : all

  const open = (notification: NotificationItem) => {
    if (!notification.readAtUtc) markRead.mutate(notification.id)
    if (notification.link) navigate(notification.link)
  }

  return (
    <Box sx={{ minHeight: 'calc(100vh - 72px)', bgcolor: 'background.default' }}>
      <Stack sx={{ p: { xs: 2.5, md: 4 }, maxWidth: 800, mx: 'auto' }} spacing={2.5}>
        <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={2}>
          <Stack direction="row" spacing={1.5} alignItems="center">
            <Badge badgeContent={unreadCount} color="error" max={99}>
              <NotificationsRounded sx={{ fontSize: 32, color: 'text.primary' }} />
            </Badge>
            <Box>
              <Typography variant="h1" sx={{ fontSize: '1.9rem', fontWeight: 800, color: 'text.primary' }}>
                Thông báo
              </Typography>
              <Typography color="text.secondary">
                {unreadCount > 0 ? `${unreadCount} thông báo chưa đọc` : 'Bạn đã đọc hết thông báo'}
              </Typography>
            </Box>
          </Stack>
          <Stack direction="row" spacing={1} alignItems="center">
            <ToggleButtonGroup
              size="small"
              exclusive
              value={filter}
              onChange={(_, value: Filter | null) => value && setFilter(value)}
              aria-label="Lọc thông báo"
            >
              <ToggleButton value="all">Tất cả</ToggleButton>
              <ToggleButton value="unread">Chưa đọc</ToggleButton>
            </ToggleButtonGroup>
            <Button
              variant="outlined"
              size="small"
              startIcon={<MarkEmailReadRounded />}
              disabled={unreadCount === 0 || markAllRead.isPending}
              onClick={() => markAllRead.mutate()}
            >
              Đọc tất cả
            </Button>
          </Stack>
        </Stack>

        {notificationsQuery.isPending ? (
          <Box sx={{ display: 'grid', placeItems: 'center', minHeight: 240 }}>
            <CircularProgress />
          </Box>
        ) : notificationsQuery.isError ? (
          <Alert
            severity="error"
            action={<Button color="inherit" size="small" onClick={() => void notificationsQuery.refetch()}>Thử lại</Button>}
          >
            Không tải được thông báo.
          </Alert>
        ) : notifications.length === 0 ? (
          <Box sx={{ p: 6, textAlign: 'center', borderRadius: 3, border: '1px dashed', borderColor: 'divider' }}>
            <NotificationsRounded sx={{ fontSize: 48, color: 'text.disabled', mb: 2 }} />
            <Typography color="text.secondary">
              {filter === 'unread' ? 'Không có thông báo chưa đọc.' : 'Chưa có thông báo nào.'}
            </Typography>
          </Box>
        ) : (
          <Stack spacing={1.5}>
            {notifications.map((notification) => {
              const unread = !notification.readAtUtc
              return (
                <Card
                  key={notification.id}
                  variant="outlined"
                  sx={{
                    borderColor: unread ? 'primary.main' : 'divider',
                    bgcolor: unread ? 'action.hover' : 'background.paper',
                  }}
                >
                  <CardActionArea onClick={() => open(notification)}>
                    <CardContent sx={{ p: 2.5 }}>
                      <Stack direction="row" spacing={2} alignItems="flex-start">
                        <Box sx={{ color: unread ? 'primary.main' : 'text.disabled', mt: 0.25 }}>
                          {typeIcon[notification.type] ?? <InfoRounded />}
                        </Box>
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1} sx={{ mb: 0.5 }}>
                            <Typography sx={{ fontWeight: unread ? 800 : 600, fontSize: '1rem' }}>
                              {notification.title}
                            </Typography>
                            {unread && <Chip size="small" color="primary" label="Mới" />}
                          </Stack>
                          <Typography variant="body2" color="text.secondary" sx={{ mb: 1, lineHeight: 1.6 }}>
                            {notification.message}
                          </Typography>
                          <Typography variant="caption" color="text.disabled">
                            {formatNotificationTime(notification.createdAtUtc)}
                          </Typography>
                        </Box>
                      </Stack>
                    </CardContent>
                  </CardActionArea>
                </Card>
              )
            })}
          </Stack>
        )}
      </Stack>
      <Snackbar
        open={markRead.isError || markAllRead.isError}
        autoHideDuration={5000}
        onClose={() => {
          markRead.reset()
          markAllRead.reset()
        }}
      >
        <Alert severity="error" onClose={() => { markRead.reset(); markAllRead.reset() }}>
          Không thể cập nhật trạng thái thông báo. Vui lòng thử lại.
        </Alert>
      </Snackbar>
    </Box>
  )
}
