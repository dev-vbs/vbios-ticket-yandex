import { Box, Group, SimpleGrid, Stack, Text, ThemeIcon } from '@mantine/core'
import { IconArrowsUpDown, IconCalendar } from '@tabler/icons-react'

import { useTranslation } from '@shared/hooks'
import { formatDate } from '@shared/utils/config-parser'

import { useSubscription } from '@entities/subscription-info-store'

import classes from './subscription-info-cards.module.css'

type ColorVariant = 'blue' | 'cyan' | 'green' | 'orange' | 'red' | 'teal' | 'violet' | 'yellow'

const iconColorClasses: Record<ColorVariant, string> = {
    blue: classes.iconBlue,
    cyan: classes.iconCyan,
    green: classes.iconGreen,
    teal: classes.iconTeal,
    red: classes.iconRed,
    yellow: classes.iconYellow,
    orange: classes.iconOrange,
    violet: classes.iconViolet
}

interface CardItemProps {
    color: ColorVariant
    icon: React.ReactNode
    label: string
    value: string
    progress?: number
}

const CardItem = ({ icon, label, value, color, progress }: CardItemProps) => {
    return (
        <Box className={classes.cardItem}>
            <Group gap="xs" wrap="nowrap">
                <ThemeIcon
                    className={iconColorClasses[color]}
                    color={color}
                    radius="md"
                    size={36}
                    style={{ flexShrink: 0 }}
                    variant="light"
                >
                    {icon}
                </ThemeIcon>
                <Stack gap={2} style={{ minWidth: 0, flex: 1 }}>
                    <Text
                        c="dimmed"
                        className={classes.label}
                        fw={500}
                        lh={1}
                        size="xs"
                        tt="uppercase"
                    >
                        {label}
                    </Text>
                    <Text
                        c="var(--mantine-color-text)"
                        className={classes.value}
                        fw={600}
                        size="sm"
                    >
                        {value}
                    </Text>
                </Stack>
            </Group>
            {progress !== undefined && (
                <Box
                    aria-label={`${label}: ${progress}%`}
                    aria-valuemax={100}
                    aria-valuemin={0}
                    aria-valuenow={progress}
                    className={classes.trafficProgress}
                    role="progressbar"
                >
                    <span style={{ width: `${progress}%` }} />
                </Box>
            )}
        </Box>
    )
}

interface IProps {
    isMobile: boolean
}

export const SubscriptionInfoCardsWidget = ({ isMobile: _ }: IProps) => {
    const { t, currentLang, baseTranslations } = useTranslation()
    const subscription = useSubscription()

    const { user } = subscription

    const bandwidthValue =
        user.trafficLimit === '0'
            ? `${user.trafficUsed} / ∞`
            : `${user.trafficUsed} / ${user.trafficLimit}`
    const trafficUsedBytes = Number(user.trafficUsedBytes)
    const trafficLimitBytes = Number(user.trafficLimitBytes)
    const trafficProgress =
        Number.isFinite(trafficUsedBytes) &&
        Number.isFinite(trafficLimitBytes) &&
        trafficLimitBytes > 0
            ? Math.min(100, Math.max(0, Math.round((trafficUsedBytes / trafficLimitBytes) * 100)))
            : undefined

    return (
        <SimpleGrid cols={{ base: 2 }} spacing="xs" verticalSpacing="xs">
            <CardItem
                color="orange"
                icon={<IconCalendar size={18} />}
                label={t(baseTranslations.expires)}
                value={formatDate(user.expiresAt, currentLang, baseTranslations)}
            />

            <CardItem
                color="teal"
                icon={<IconArrowsUpDown size={18} />}
                label={t(baseTranslations.bandwidth)}
                progress={trafficProgress}
                value={bandwidthValue}
            />
        </SimpleGrid>
    )
}
