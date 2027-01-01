import SwiftUI

private enum AuthMode: String, CaseIterable, Identifiable {
    case signIn = "Sign In"
    case register = "Create Account"
    case guest = "Play as Guest"

    var id: String { rawValue }
}

public struct AuthView: View {
    @ObservedObject var vm: AppViewModel

    @State private var mode: AuthMode = .signIn
    @State private var login: String = ""
    @State private var email: String = ""
    @State private var username: String = ""
    @State private var password: String = ""
    @State private var marketingOptIn: Bool = false
    @State private var guestName: String = ""

    public init(vm: AppViewModel) {
        self.vm = vm
    }

    public var body: some View {
        ZStack {
            BingoColors.bg
                .ignoresSafeArea()

            ScrollView {
                VStack(spacing: 24) {
                    headerSection

                    VStack(spacing: 18) {
                        Picker("Mode", selection: $mode) {
                            ForEach(AuthMode.allCases) { item in
                                Text(item.rawValue).tag(item)
                            }
                        }
                        .pickerStyle(.segmented)
                        .onChange(of: mode) { _ in
                            vm.clearError()
                        }

                        if let error = vm.errorMessage, !error.isEmpty {
                            errorBanner(error)
                        }

                        Group {
                            switch mode {
                            case .signIn:
                                signInForm
                            case .register:
                                registerForm
                            case .guest:
                                guestForm
                            }
                        }

                        if vm.busy {
                            ProgressView()
                                .tint(BingoColors.primary)
                                .padding(.top, 4)
                        }
                    }
                    .padding(24)
                    .background(BingoColors.card)
                    .overlay(
                        RoundedRectangle(cornerRadius: 18)
                            .stroke(BingoColors.border, lineWidth: 1)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: 18))
                    .frame(maxWidth: 460)
                }
                .padding(.horizontal, 20)
                .padding(.vertical, 36)
                .frame(maxWidth: .infinity)
            }
        }
        .onAppear {
            if guestName.isEmpty && !vm.hostPlayerName.isEmpty {
                guestName = vm.hostPlayerName
            }
        }
    }

    private var headerSection: some View {
        VStack(spacing: 10) {
            ZStack {
                Circle()
                    .fill(BingoColors.primary.opacity(0.18))
                    .frame(width: 68, height: 68)
                Image(systemName: "party.popper.fill")
                    .font(.system(size: 30, weight: .semibold))
                    .foregroundColor(BingoColors.primary)
            }

            Text("Ultimate Bingo Party")
                .font(.system(size: 28, weight: .bold, design: .rounded))
                .foregroundColor(BingoColors.text)

            HStack(spacing: 8) {
                Text(vm.api.config.environmentDisplayLabel.uppercased())
                    .font(.caption2.weight(.bold))
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(vm.api.config.isStage ? BingoColors.warn.opacity(0.22) : BingoColors.success.opacity(0.22))
                    .foregroundColor(vm.api.config.isStage ? BingoColors.warn : BingoColors.success)
                    .clipShape(Capsule())

                Text(vm.api.config.host)
                    .font(.caption)
                    .foregroundColor(BingoColors.muted)
                    .lineLimit(1)
            }
        }
    }

    private func errorBanner(_ message: String) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "exclamationmark.triangle.fill")
                .foregroundColor(BingoColors.danger)
            Text(message)
                .font(.footnote)
                .foregroundColor(BingoColors.text)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button {
                vm.clearError()
            } label: {
                Image(systemName: "xmark")
                    .font(.caption.weight(.bold))
                    .foregroundColor(BingoColors.muted)
            }
        }
        .padding(12)
        .background(BingoColors.danger.opacity(0.15))
        .overlay(
            RoundedRectangle(cornerRadius: 10)
                .stroke(BingoColors.danger.opacity(0.45), lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 10))
    }

    private var signInForm: some View {
        VStack(spacing: 14) {
            styledField(title: "Email or Username", text: $login, isSecure: false)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()

            styledField(title: "Password", text: $password, isSecure: true)

            primaryButton(title: "Sign In", icon: "arrow.right.circle.fill") {
                Task {
                    await vm.signIn(login: login, password: password)
                }
            }
        }
    }

    private var registerForm: some View {
        VStack(spacing: 14) {
            styledField(title: "Email", text: $email, isSecure: false)
                .textInputAutocapitalization(.never)
                .keyboardType(.emailAddress)
                .autocorrectionDisabled()

            styledField(title: "Username", text: $username, isSecure: false)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()

            styledField(title: "Password", text: $password, isSecure: true)

            Toggle(isOn: $marketingOptIn) {
                Text("Send me product updates and party pack news")
                    .font(.footnote)
                    .foregroundColor(BingoColors.muted)
            }
            .tint(BingoColors.primary)

            primaryButton(title: "Create Account", icon: "person.badge.plus") {
                Task {
                    await vm.register(
                        email: email,
                        username: username,
                        password: password,
                        marketingOptIn: marketingOptIn
                    )
                }
            }
        }
    }

    private var guestForm: some View {
        VStack(spacing: 14) {
            Text("Jump straight into hosting with shared catalog packs. Guest sessions are temporary and do not persist across app restarts.")
                .font(.footnote)
                .foregroundColor(BingoColors.muted)
                .frame(maxWidth: .infinity, alignment: .leading)

            styledField(title: "Player Name (max 15 chars)", text: $guestName, isSecure: false)
                .onChange(of: guestName) { newValue in
                    if newValue.count > 15 {
                        guestName = String(newValue.prefix(15))
                    }
                }

            primaryButton(title: "Play as Guest", icon: "sparkles") {
                Task {
                    await vm.playAsGuest(playerName: guestName)
                }
            }
        }
    }

    @ViewBuilder
    private func styledField(title: String, text: Binding<String>, isSecure: Bool) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title)
                .font(.caption.weight(.semibold))
                .foregroundColor(BingoColors.muted)

            Group {
                if isSecure {
                    SecureField(title, text: text)
                } else {
                    TextField(title, text: text)
                }
            }
            .foregroundColor(BingoColors.text)
            .padding(.horizontal, 12)
            .padding(.vertical, 11)
            .background(BingoColors.elevated)
            .overlay(
                RoundedRectangle(cornerRadius: 10)
                    .stroke(BingoColors.border, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 10))
        }
    }

    private func primaryButton(title: String, icon: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: icon)
                Text(title)
                    .fontWeight(.semibold)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 13)
            .background(vm.busy ? BingoColors.primary.opacity(0.6) : BingoColors.primary)
            .foregroundColor(.white)
            .clipShape(RoundedRectangle(cornerRadius: 12))
        }
        .disabled(vm.busy)
        .padding(.top, 4)
    }
}
