import React from 'react';
import { GoogleProfileScreen } from '../screens/auth/GoogleProfileScreen';
import { NavigationContainer, DefaultTheme, DarkTheme } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { useTheme } from '../theme/ThemeProvider';
import { useApp } from '../store/AppContext';
import { TabBar } from '../components/TabBar';
import type { RootStackParamList, TabParamList } from './types';
import { WelcomeScreen } from '../screens/auth/WelcomeScreen';
import { LoginScreen } from '../screens/auth/LoginScreen';
import { RegisterScreen } from '../screens/auth/RegisterScreen';
import { ForgotPasswordScreen } from '../screens/auth/ForgotPasswordScreen';
import { ClientHomeScreen } from '../screens/client/ClientHomeScreen';
import { ClientRequestsScreen } from '../screens/client/ClientRequestsScreen';
import { NewRequestScreen } from '../screens/client/NewRequestScreen';
import { RequestDetailScreen } from '../screens/client/RequestDetailScreen';
import { PaymentScreen } from '../screens/client/PaymentScreen';
import { PaymentGatewayScreen } from '../screens/client/PaymentGatewayScreen';
import { ProDashboardScreen } from '../screens/transitaire/ProDashboardScreen';
import { ProRequestsScreen } from '../screens/transitaire/ProRequestsScreen';
import { ProRequestDetailScreen } from '../screens/transitaire/ProRequestDetailScreen';
import { OfferFormScreen } from '../screens/transitaire/OfferFormScreen';
import { ProProfileFormScreen } from '../screens/transitaire/ProProfileFormScreen';
import { ProfileScreen } from '../screens/common/ProfileScreen';
import { AccountDeletionVerifyScreen } from '../screens/common/AccountDeletionVerifyScreen';
import { EditProfileScreen } from '../screens/common/EditProfileScreen';
import { ChangePasswordScreen } from '../screens/common/ChangePasswordScreen';
import { NotificationsScreen } from '../screens/common/NotificationsScreen';
import { SupportScreen } from '../screens/common/SupportScreen';
import { useLang } from '../hooks/useLang';

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator<TabParamList>();

function ClientTabs() {
  const { t } = useLang();
  return (
    <Tab.Navigator tabBar={(p) => <TabBar {...p} />} screenOptions={{ headerShown: false }}>
      <Tab.Screen name="ClientHome" component={ClientHomeScreen} options={{ title: t('tabs.home') }} />
      <Tab.Screen name="ClientRequests" component={ClientRequestsScreen} options={{ title: t('tabs.requests') }} />
      <Tab.Screen name="Support" component={SupportScreen} options={{ title: t('tabs.support') }} />
      <Tab.Screen name="ClientProfile" component={ProfileScreen} options={{ title: t('tabs.profile') }} />
    </Tab.Navigator>
  );
}

function ProTabs() {
  const { t } = useLang();
  return (
    <Tab.Navigator tabBar={(p) => <TabBar {...p} />} screenOptions={{ headerShown: false }}>
      <Tab.Screen name="ProDashboard" component={ProDashboardScreen} options={{ title: t('tabs.dashboard') }} />
      <Tab.Screen name="ProRequests" component={ProRequestsScreen} options={{ title: t('tabs.proRequests') }} />
      <Tab.Screen name="Support" component={SupportScreen} options={{ title: t('tabs.support') }} />
      <Tab.Screen name="ProProfile" component={ProfileScreen} options={{ title: t('tabs.profile') }} />
    </Tab.Navigator>
  );
}

export function AppNavigator() {
  const { colors, dark } = useTheme();
  const { user } = useApp();

  const base = dark ? DarkTheme : DefaultTheme;
  const theme = { ...base, colors: { ...base.colors, background: colors.bg, card: colors.bg, text: colors.text, border: colors.border, primary: colors.blue } };

  let content: React.ReactNode;
  if (!user) {
    content = (
      <>
        <Stack.Screen name="Welcome" component={WelcomeScreen} />
        <Stack.Screen name="Login" component={LoginScreen} />
        <Stack.Screen name="Register" component={RegisterScreen} />
        <Stack.Screen name="GoogleProfile" component={GoogleProfileScreen} />
        <Stack.Screen name="ForgotPassword" component={ForgotPasswordScreen} />
      </>
    );
  } else if (user.role === 'client') {
    content = (
      <>
        <Stack.Screen name="ClientTabs" component={ClientTabs} />
        <Stack.Screen name="NewRequest" component={NewRequestScreen} />
        <Stack.Screen name="RequestDetail" component={RequestDetailScreen} />
        <Stack.Screen name="Payment" component={PaymentScreen} />
        <Stack.Screen name="PaymentGateway" component={PaymentGatewayScreen} />
        <Stack.Screen name="Notifications" component={NotificationsScreen} />
        <Stack.Screen name="Support" component={SupportScreen} />
        <Stack.Screen name="AccountDeletionVerify" component={AccountDeletionVerifyScreen} />
        <Stack.Screen name="EditProfile" component={EditProfileScreen} />
        <Stack.Screen name="ChangePassword" component={ChangePasswordScreen} />
      </>
    );
  } else if (user.pro?.status === 'incomplete' && !user.pro.company) {
    // Première connexion : le profil professionnel doit d'abord être complété (cahier §7.2.1).
    content = <Stack.Screen name="ProProfileForm" component={ProProfileFormScreen} />;
  } else {
    content = (
      <>
        <Stack.Screen name="ProTabs" component={ProTabs} />
        <Stack.Screen name="ProRequestDetail" component={ProRequestDetailScreen} />
        <Stack.Screen name="OfferForm" component={OfferFormScreen} />
        <Stack.Screen name="ProProfileForm" component={ProProfileFormScreen} />
        <Stack.Screen name="Notifications" component={NotificationsScreen} />
        <Stack.Screen name="AccountDeletionVerify" component={AccountDeletionVerifyScreen} />
        <Stack.Screen name="ChangePassword" component={ChangePasswordScreen} />
      </>
    );
  }

  return (
    <NavigationContainer theme={theme} key={user?.id ?? 'guest'}>
      <Stack.Navigator screenOptions={{ headerShown: false, animation: 'slide_from_right', contentStyle: { backgroundColor: colors.bg } }}>
        {content}
      </Stack.Navigator>
    </NavigationContainer>
  );
}
