import { ActionIcon, Anchor, Badge, Box, Button, Container, Group, Image, Paper, Stack, Text, Title, useMantineColorScheme } from '@mantine/core'
import { useClipboard } from '@mantine/hooks'
import { IconArrowLeft, IconArrowRight, IconCheck, IconCopy, IconDeviceMobile, IconWallet, IconSun, IconMoon, IconShieldCheck, IconQrcode } from '@tabler/icons-react'
import { TSubscriptionPagePlatformKey } from '@remnawave/subscription-page-types'
import { useSubscription } from '@entities/subscription-info-store'
import { useAppConfig, useAppConfigStoreActions, useCurrentLang } from '@entities/app-config-store'
import { constructSubscriptionUrl } from '@shared/utils/construct-subscription-url'
import { LanguagePicker } from '@shared/ui/language-picker/language-picker.shared'
import { Page } from '@shared/ui'
import {
    AccordionBlockRenderer, CardsBlockRenderer, InstallationGuideConnector, MinimalBlockRenderer,
    RawKeysWidget, SubscriptionInfoCardsWidget, SubscriptionInfoCollapsedWidget,
    SubscriptionInfoExpandedWidget, SubscriptionLinkWidget, TimelineBlockRenderer
} from '@widgets/main'

interface IMainPageComponentProps {
    isMobile: boolean
    platform: TSubscriptionPagePlatformKey | undefined
}

const BLOCK_RENDERERS = {
    cards: CardsBlockRenderer,
    timeline: TimelineBlockRenderer,
    accordion: AccordionBlockRenderer,
    minimal: MinimalBlockRenderer
} as const

const SUBSCRIPTION_INFO_BLOCK_RENDERERS = {
    cards: SubscriptionInfoCardsWidget,
    collapsed: SubscriptionInfoCollapsedWidget,
    expanded: SubscriptionInfoExpandedWidget,
    hidden: null
} as const

export const MainPageComponent = ({ isMobile, platform }: IMainPageComponentProps) => {
    const { colorScheme, toggleColorScheme } = useMantineColorScheme()
    const clipboard = useClipboard({ timeout: 2000 })
    const config = useAppConfig()
    const subscription = useSubscription()
    const currentLang = useCurrentLang()
    const { setLanguage } = useAppConfigStoreActions()
    const cabinetUrl = document.querySelector<HTMLMetaElement>('meta[name="vbios-cabinet-url"]')?.content || ''
    const serviceId = new URLSearchParams(window.location.search).get('shm_service')
    const validServiceId = serviceId && /^[1-9]\d{0,14}$/.test(serviceId) ? serviceId : null
    const cabinet = cabinetUrl.startsWith('https://') ? cabinetUrl.replace(/\/+$/, '') : ''
    const serviceUrl = cabinet ? `${cabinet}/services${validServiceId ? `/${validServiceId}` : ''}` : ''
    const subscriptionUrl = constructSubscriptionUrl(window.location.href, subscription.user.shortUuid)
    const isActive = subscription.user.userStatus === 'ACTIVE'
    const hasCustomLogo = !!config.brandingSettings.logoUrl && !config.brandingSettings.logoUrl.includes('docs.rw')
    const hasPlatformApps: Record<TSubscriptionPagePlatformKey, boolean> = {
        ios: Boolean(config.platforms.ios?.apps.length),
        android: Boolean(config.platforms.android?.apps.length),
        linux: Boolean(config.platforms.linux?.apps.length),
        macos: Boolean(config.platforms.macos?.apps.length),
        windows: Boolean(config.platforms.windows?.apps.length),
        androidTV: Boolean(config.platforms.androidTV?.apps.length),
        appleTV: Boolean(config.platforms.appleTV?.apps.length)
    }
    const SubscriptionInfoBlockRenderer = SUBSCRIPTION_INFO_BLOCK_RENDERERS[config.uiConfig.subscriptionInfoBlockType]
    const hasGuide = Object.values(hasPlatformApps).some(Boolean)

    return (
        <Page>
            <a className="subscription-skip" href="#subscription-overview">Перейти к подписке</a>
            <Box className="header-wrapper" py="sm">
                <Container maw={1240} px={{ base: 'md', sm: 'lg' }}>
                    <Group justify="space-between" wrap="nowrap">
                        <Group className="subscription-brand" gap="sm" wrap="nowrap">
                            <Image alt="" fit="contain" src={hasCustomLogo ? config.brandingSettings.logoUrl : '/assets/favicon.svg'} w={32} h={32} />
                            <Text fw={750} size="lg">{config.brandingSettings.title}</Text>
                        </Group>
                        <Group gap="xs" wrap="nowrap">
                            {cabinet && <Button component="a" href={serviceUrl} variant="subtle" size="compact-sm">Личный кабинет</Button>}
                            <ActionIcon variant="light" size="lg" aria-label="Сменить тему" onClick={() => toggleColorScheme()}>{colorScheme === 'dark' ? <IconSun size={19} /> : <IconMoon size={19} />}</ActionIcon>
                            <SubscriptionLinkWidget hideGetLink supportUrl={config.brandingSettings.supportUrl} />
                        </Group>
                    </Group>
                </Container>
            </Box>

            <Container maw={1240} px={{ base: 'md', sm: 'lg' }} py="xl" className="subscription-content">
                <Stack gap="xl">
                    {serviceUrl && <Anchor href={serviceUrl} size="sm" className="subscription-back"><IconArrowLeft size={16} /> Моя услуга</Anchor>}
                    <div id="subscription-overview" className="subscription-hero">
                        <section className="subscription-hero-copy" aria-labelledby="subscription-heading">
                            <Title id="subscription-heading" order={1} className="subscription-hero-title">Ваша подписка.<br /><span>Ваш доступ.</span></Title>
                            <Text className="subscription-hero-description">Проверьте статус подписки и добавьте её в приложение на своём устройстве.</Text>
                            <Group className="subscription-primary-actions" gap="sm">
                                {hasGuide && <Button component="a" href="#installation-guide" size="md" radius="md" rightSection={<IconArrowRight size={17} />}>Подключить устройство</Button>}
                                {!config.baseSettings.hideGetLinkButton && <Button component="a" href="#subscription-connect" size="md" variant="light" leftSection={<IconQrcode size={18} />}>Ссылка и QR-код</Button>}
                            </Group>
                        </section>
                        <Paper withBorder radius="lg" p={{ base: 'md', sm: 'xl' }} className="subscription-panel subscription-summary">
                            <Group justify="space-between" align="flex-start" gap="sm">
                                <Group gap="sm" wrap="nowrap" className="subscription-summary__identity">
                                    <span className="subscription-icon-wrap"><IconShieldCheck className="subscription-shield" size={25} stroke={1.7} aria-hidden="true" /></span>
                                    <div><Text size="sm" c="dimmed">Подписка</Text><Title order={2} className="subscription-title">{SubscriptionInfoBlockRenderer ? subscription.user.username : 'Подключение'}</Title></div>
                                </Group>
                                {SubscriptionInfoBlockRenderer && <Badge color={isActive ? 'teal' : 'orange'} variant="light">{isActive ? 'Активна' : 'Неактивна'}</Badge>}
                            </Group>
                            {SubscriptionInfoBlockRenderer && <Box mt="lg"><SubscriptionInfoBlockRenderer isMobile={isMobile} /></Box>}
                            {serviceUrl && <Button component="a" href={serviceUrl} variant="light" fullWidth mt="lg" rightSection={<IconArrowRight size={17} />}>Управлять подпиской</Button>}
                        </Paper>
                    </div>
                    {(!config.baseSettings.hideGetLinkButton || cabinet) && <div className="subscription-workspace">
                        {!config.baseSettings.hideGetLinkButton && <Paper component="section" id="subscription-connect" aria-labelledby="subscription-connect-heading" withBorder radius="lg" p={{ base: 'md', sm: 'xl' }} className="subscription-panel">
                            <Stack gap="md">
                                <Group gap="sm"><IconQrcode size={22} aria-hidden="true" /><Title id="subscription-connect-heading" order={2} size="h4">Ссылка для подключения</Title></Group>
                                <Box className="subscription-address">
                                    <Text size="xs" c="dimmed" mb={6}>Ссылка подписки</Text>
                                    <Group wrap="nowrap" gap="xs"><Text className="subscription-url" size="sm">{subscriptionUrl}</Text><ActionIcon size="lg" aria-label="Скопировать ссылку подписки" variant="light" onClick={() => clipboard.copy(subscriptionUrl)}>{clipboard.copied ? <IconCheck size={17} /> : <IconCopy size={17} />}</ActionIcon></Group>
                                </Box>
                                <Group className="subscription-actions">
                                    <SubscriptionLinkWidget buttonOnly hideGetLink={false} supportUrl="" />
                                    {clipboard.copied && <Text size="sm" c="teal" role="status">Ссылка скопирована</Text>}
                                </Group>
                                <Text size="sm" c="dimmed">Не передавайте ссылку и QR-код посторонним. Они дают доступ к подписке.</Text>
                            </Stack>
                        </Paper>}
                        {cabinet && <Paper component="section" aria-labelledby="subscription-billing-heading" withBorder radius="lg" p={{ base: 'md', sm: 'xl' }} className="subscription-panel subscription-account">
                            <Stack gap="md">
                                <Group gap="sm"><IconWallet size={22} aria-hidden="true" /><Title id="subscription-billing-heading" order={2} size="h4">Оплата и настройки</Title></Group>
                                <Text size="sm" c="dimmed">Пополняйте баланс SHM, проверяйте срок действия и управляйте устройствами в личном кабинете.</Text>
                                <Button component="a" href={serviceUrl} variant="light" leftSection={<IconDeviceMobile size={18} />}>Устройства и тариф</Button>
                                <Button component="a" href={cabinet + '/balance'} variant="default" leftSection={<IconWallet size={18} />}>Баланс и оплата</Button>
                            </Stack>
                        </Paper>}
                    </div>}

                    {hasGuide && <Box id="installation-guide"><InstallationGuideConnector BlockRenderer={BLOCK_RENDERERS[config.uiConfig.installationGuidesBlockType]} hasPlatformApps={hasPlatformApps} isMobile={isMobile} platform={platform} /></Box>}
                    <RawKeysWidget isMobile={isMobile} />

                    <footer className="subscription-footer">
                        <Text size="sm" c="dimmed">{config.brandingSettings.title}</Text>
                        <LanguagePicker currentLang={currentLang} locales={config.locales} onLanguageChange={setLanguage} />
                    </footer>
                </Stack>
            </Container>
        </Page>
    )
}
