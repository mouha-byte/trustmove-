export type RootStackParamList = {
  Welcome: undefined;
  Login: undefined;
  Register: undefined;
  GoogleProfile: { idToken: string; email: string; firstName: string; lastName: string };
  ForgotPassword: undefined;
  ClientTabs: undefined;
  ProTabs: undefined;
  NewRequest: undefined;
  RequestDetail: { id: string };
  Payment: { id: string };
  PaymentGateway: { paymentId: string; amount: number; redirectUrl: string };
  Notifications: undefined;
  AccountDeletionVerify: { email?: string; challengeId?: string };
  ProProfileForm: undefined;
  ProRequestDetail: { id: string };
  OfferForm: { id: string };
  Support: undefined;
  EditProfile: undefined;
  ChangePassword: undefined;

  ClientRequests: undefined;
};

export type TabParamList = {
  ClientHome: undefined;
  ClientRequests: undefined;
  Support: undefined;
  ClientProfile: undefined;
  ProDashboard: undefined;
  ProRequests: { initialSegment?: 'requests' | 'offers' | 'files' } | undefined;
  ProProfile: undefined;
};
